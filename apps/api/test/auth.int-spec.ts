import type { NestExpressApplication } from '@nestjs/platform-express';
import { API, createTestApp, newClient, registerUser, unique } from './helpers';

function refreshCookie(headers: Record<string, unknown>): string | undefined {
  const cookies = (headers['set-cookie'] as string[] | undefined) ?? [];
  return cookies.find((c) => c.startsWith('bookeasy_rt='));
}

describe('Auth (integration)', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('registers a user, returns an access token and sets a locked-down refresh cookie', async () => {
    const email = `${unique('reg')}@Example.com`;
    const res = await newClient(app)
      .post(`${API}/auth/register`)
      .send({ name: 'Ayesha', email, password: 'correct-horse-battery' })
      .expect(201);

    expect(res.body.accessToken).toEqual(expect.any(String));
    expect(res.body.user).toEqual({
      id: expect.any(String),
      name: 'Ayesha',
      email: email.toLowerCase(),
    });
    const cookie = refreshCookie(res.headers);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(cookie).toMatch(/Path=\/api\/v1\/auth/);
    // The password hash never leaves the server.
    expect(JSON.stringify(res.body)).not.toMatch(/argon2|passwordHash/);
  });

  it('rejects a duplicate email with 409', async () => {
    const user = await registerUser(app);
    await newClient(app)
      .post(`${API}/auth/register`)
      .send({ name: 'Someone', email: user.email.toUpperCase(), password: 'another-password' })
      .expect(409);
  });

  it('returns field-level validation errors', async () => {
    const res = await newClient(app)
      .post(`${API}/auth/register`)
      .send({ name: 'A', email: 'not-an-email', password: 'short' })
      .expect(400);
    const paths = (res.body.issues as { path: string }[]).map((i) => i.path).sort();
    expect(paths).toEqual(['email', 'name', 'password']);
  });

  it('gives the same answer for an unknown email and a wrong password', async () => {
    const user = await registerUser(app);
    const wrongPassword = await newClient(app)
      .post(`${API}/auth/login`)
      .send({ email: user.email, password: 'wrong-password' })
      .expect(401);
    const unknownEmail = await newClient(app)
      .post(`${API}/auth/login`)
      .send({ email: `${unique('nobody')}@example.com`, password: 'wrong-password' })
      .expect(401);
    expect(wrongPassword.body.message).toBe(unknownEmail.body.message);
  });

  it('protects routes by default and identifies the caller from the access token', async () => {
    await newClient(app).get(`${API}/auth/me`).expect(401);
    await newClient(app).get(`${API}/auth/me`).auth('garbage', { type: 'bearer' }).expect(401);

    const user = await registerUser(app, 'Bilal');
    const res = await user.client
      .get(`${API}/auth/me`)
      .auth(user.token, { type: 'bearer' })
      .expect(200);
    expect(res.body).toEqual({
      user: { id: expect.any(String), name: 'Bilal', email: user.email },
      memberships: [],
    });
  });

  it('rotates the refresh token on every use', async () => {
    const user = await registerUser(app);
    const first = await user.client.post(`${API}/auth/refresh`).expect(200);
    const second = await user.client.post(`${API}/auth/refresh`).expect(200);
    expect(first.body.accessToken).toEqual(expect.any(String));
    expect(refreshCookie(first.headers)).not.toBe(refreshCookie(second.headers));
  });

  it('detects reuse of an old refresh token and revokes the whole session family', async () => {
    const user = await registerUser(app);
    const stolen = refreshCookie(
      (await user.client.post(`${API}/auth/refresh`).expect(200)).headers,
    )!.split(';')[0]!;

    // The legitimate client rotates past the stolen token…
    await user.client.post(`${API}/auth/refresh`).expect(200);
    // …then the attacker replays it: rejected, and the family is revoked.
    await newClient(app).post(`${API}/auth/refresh`).set('Cookie', stolen).expect(401);
    // The legitimate client's current token stopped working too, forcing a fresh login.
    await user.client.post(`${API}/auth/refresh`).expect(401);
  });

  it('logs out by revoking the refresh token', async () => {
    const user = await registerUser(app);
    await user.client.post(`${API}/auth/logout`).expect(204);
    await user.client.post(`${API}/auth/refresh`).expect(401);
  });

  it('rate-limits login attempts per client IP', async () => {
    const attacker = newClient(app);
    const attempt = () =>
      attacker
        .post(`${API}/auth/login`)
        .send({ email: 'victim@example.com', password: 'guess-guess' });
    for (let i = 0; i < 10; i++) await attempt().expect(401);
    await attempt().expect(429);
    // A different client is unaffected.
    await newClient(app)
      .post(`${API}/auth/login`)
      .send({ email: 'victim@example.com', password: 'guess-guess' })
      .expect(401);
  });
});
