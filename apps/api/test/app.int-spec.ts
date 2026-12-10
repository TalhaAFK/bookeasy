import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';

/** Boots the real AppModule against the Postgres and Redis from DATABASE_URL / REDIS_URL. */
describe('App (integration)', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /health reports the process is alive', async () => {
    await request(app.getHttpServer()).get('/health').expect(200, { status: 'ok' });
  });

  it('GET /health/ready reaches the real database and redis', async () => {
    const res = await request(app.getHttpServer()).get('/health/ready').expect(200);
    expect(res.body).toEqual({ status: 'ok', checks: { database: 'ok', redis: 'ok' } });
  });

  it('echoes a caller-supplied request id and generates one otherwise', async () => {
    const echoed = await request(app.getHttpServer()).get('/health').set('x-request-id', 'abc-123');
    expect(echoed.headers['x-request-id']).toBe('abc-123');

    const generated = await request(app.getHttpServer()).get('/health');
    expect(generated.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('sends security headers from helmet', async () => {
    const res = await request(app.getHttpServer()).get('/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('allows CORS only for the configured web origin', async () => {
    const webOrigin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';
    const allowed = await request(app.getHttpServer()).get('/health').set('Origin', webOrigin);
    expect(allowed.headers['access-control-allow-origin']).toBe(webOrigin);

    // The server always names the one allowed origin; the *browser* enforces CORS by
    // comparing it with the page's origin, so evil.example's script can't read the response.
    const other = await request(app.getHttpServer())
      .get('/health')
      .set('Origin', 'https://evil.example');
    expect(other.headers['access-control-allow-origin']).not.toBe('https://evil.example');
  });

  it('serves the OpenAPI document', async () => {
    const res = await request(app.getHttpServer()).get('/api/docs-json').expect(200);
    expect(res.body.info.title).toBe('BookEasy API');
    expect(Object.keys(res.body.paths)).toEqual(
      expect.arrayContaining(['/health', '/health/ready']),
    );
  });

  it('returns JSON 404 for unknown API routes', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/does-not-exist').expect(404);
    expect(res.body.statusCode).toBe(404);
  });
});
