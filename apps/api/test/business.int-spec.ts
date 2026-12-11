import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  API,
  createBusiness,
  createTestApp,
  newClient,
  registerUser,
  unique,
  type TestUser,
} from './helpers';

describe('Businesses, services, staff, hours and time off (integration)', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  const as = (user: TestUser) => ({
    get: (path: string) => user.client.get(`${API}${path}`).auth(user.token, { type: 'bearer' }),
    post: (path: string, body?: object) =>
      user.client.post(`${API}${path}`).auth(user.token, { type: 'bearer' }).send(body),
    put: (path: string, body: object) =>
      user.client.put(`${API}${path}`).auth(user.token, { type: 'bearer' }).send(body),
    patch: (path: string, body: object) =>
      user.client.patch(`${API}${path}`).auth(user.token, { type: 'bearer' }).send(body),
    delete: (path: string) =>
      user.client.delete(`${API}${path}`).auth(user.token, { type: 'bearer' }),
  });

  describe('business', () => {
    it('makes the creator its owner and, for solo businesses, a staff member', async () => {
      const owner = await registerUser(app, 'Sana');
      const business = await createBusiness(owner);

      const me = await as(owner).get('/auth/me').expect(200);
      expect(me.body.memberships).toEqual([
        { role: 'OWNER', business: { id: business.id, name: 'Test Salon', slug: business.slug } },
      ]);

      const staff = await as(owner).get(`/businesses/${business.id}/staff`).expect(200);
      expect(staff.body).toEqual([
        expect.objectContaining({ displayName: 'Sana', hasAccount: true, isYou: true }),
      ]);
    });

    it('applies defaults on create and keeps other fields on a partial update', async () => {
      const owner = await registerUser(app);
      const business = await createBusiness(owner, { timezone: 'Asia/Dubai' });

      const res = await as(owner)
        .patch(`/businesses/${business.id}`, { name: 'Renamed' })
        .expect(200);
      expect(res.body).toMatchObject({
        name: 'Renamed',
        timezone: 'Asia/Dubai',
        currency: 'PKR',
        autoConfirm: true,
        plan: 'FREE',
      });
    });

    it('rejects a slug that is taken', async () => {
      const owner = await registerUser(app);
      const { slug } = await createBusiness(owner);
      await as(owner).post('/businesses', { name: 'Copycat', slug }).expect(409);
    });
  });

  describe('one person, several businesses', () => {
    it('lets an owner run several businesses, each with its own data', async () => {
      const owner = await registerUser(app, 'Ali');
      const salon = await createBusiness(owner, { name: 'Ali Salon' });
      const barbers = await createBusiness(owner, { name: 'Ali Barbers' });

      // Listed oldest first, so the dashboard's default stays stable.
      const me = await as(owner).get('/auth/me').expect(200);
      expect(me.body.memberships).toEqual([
        { role: 'OWNER', business: { id: salon.id, name: 'Ali Salon', slug: salon.slug } },
        { role: 'OWNER', business: { id: barbers.id, name: 'Ali Barbers', slug: barbers.slug } },
      ]);

      await as(owner)
        .post(`/businesses/${barbers.id}/services`, {
          name: 'Fade',
          durationMinutes: 30,
          priceMinor: 60_000,
        })
        .expect(201);
      const salonServices = await as(owner).get(`/businesses/${salon.id}/services`).expect(200);
      const barberServices = await as(owner).get(`/businesses/${barbers.id}/services`).expect(200);
      expect(salonServices.body).toEqual([]);
      expect((barberServices.body as { name: string }[]).map((s) => s.name)).toEqual(['Fade']);
    });

    it('keeps the role per business: staff in one, owner of another', async () => {
      const boss = await registerUser(app, 'Boss');
      const { id: salonId } = await createBusiness(boss, { ownerIsStaff: false });
      const staff = await as(boss)
        .post(`/businesses/${salonId}/staff`, { displayName: 'Hamza' })
        .expect(201);
      const email = `${unique('hamza')}@example.com`;
      await as(boss)
        .post(`/businesses/${salonId}/staff/${staff.body.id as string}/account`, {
          email,
          password: 'temporary-pass-1',
        })
        .expect(201);
      const client = newClient(app);
      const login = await client
        .post(`${API}/auth/login`)
        .send({ email, password: 'temporary-pass-1' })
        .expect(200);
      const hamza: TestUser = {
        client,
        token: login.body.accessToken as string,
        email,
        password: '',
      };

      // Hamza opens his own shop on the side.
      const { id: ownShopId } = await createBusiness(hamza, { name: 'Hamza Cuts' });

      const me = await as(hamza).get('/auth/me').expect(200);
      expect(
        (me.body.memberships as { role: string; business: { id: string } }[]).map((m) => [
          m.business.id,
          m.role,
        ]),
      ).toEqual([
        [salonId, 'STAFF'],
        [ownShopId, 'OWNER'],
      ]);
      // Owner powers in his shop, none in his employer's.
      await as(hamza).patch(`/businesses/${ownShopId}`, { phone: '0300 1112223' }).expect(200);
      await as(hamza).patch(`/businesses/${salonId}`, { phone: '0300 1112223' }).expect(403);
    });
  });

  describe('tenant isolation', () => {
    it('hides another business entirely — even its existence', async () => {
      const alice = await registerUser(app);
      const bob = await registerUser(app);
      const alicesBusiness = await createBusiness(alice);
      const service = await as(alice)
        .post(`/businesses/${alicesBusiness.id}/services`, {
          name: 'Haircut',
          durationMinutes: 30,
          priceMinor: 80_000,
        })
        .expect(201);

      await as(bob).get(`/businesses/${alicesBusiness.id}`).expect(404);
      await as(bob).get(`/businesses/${alicesBusiness.id}/services`).expect(404);
      await as(bob).patch(`/businesses/${alicesBusiness.id}`, { name: 'Hacked' }).expect(404);

      // Bob can't reach Alice's service through his own business id either.
      const bobsBusiness = await createBusiness(bob);
      await as(bob)
        .get(`/businesses/${bobsBusiness.id}/services/${service.body.id as string}`)
        .expect(404);
      await as(bob)
        .post(`/businesses/${bobsBusiness.id}/staff`, {
          displayName: 'Mole',
          serviceIds: [service.body.id as string],
        })
        .expect(400);
    });

    it('answers 404 for malformed ids instead of a database error', async () => {
      const owner = await registerUser(app);
      const business = await createBusiness(owner);
      await as(owner).get('/businesses/not-a-uuid').expect(404);
      await as(owner).get(`/businesses/${business.id}/services/123`).expect(404);
    });
  });

  describe('services', () => {
    it('supports create, read, partial update and soft delete', async () => {
      const owner = await registerUser(app);
      const { id: bid } = await createBusiness(owner);

      const created = await as(owner)
        .post(`/businesses/${bid}/services`, {
          name: '  Beard trim ',
          durationMinutes: 20,
          bufferAfterMinutes: 10,
          priceMinor: 50_000,
        })
        .expect(201);
      const sid = created.body.id as string;
      expect(created.body).toMatchObject({ name: 'Beard trim', isActive: true });

      const updated = await as(owner)
        .patch(`/businesses/${bid}/services/${sid}`, { priceMinor: 60_000 })
        .expect(200);
      expect(updated.body).toMatchObject({ priceMinor: 60_000, bufferAfterMinutes: 10 });

      await as(owner).delete(`/businesses/${bid}/services/${sid}`).expect(204);
      expect((await as(owner).get(`/businesses/${bid}/services`)).body).toEqual([]);
      const all = await as(owner).get(`/businesses/${bid}/services?includeInactive=true`);
      expect(all.body).toEqual([expect.objectContaining({ id: sid, isActive: false })]);
    });

    it('validates input with the shared schema', async () => {
      const owner = await registerUser(app);
      const { id: bid } = await createBusiness(owner);
      const res = await as(owner)
        .post(`/businesses/${bid}/services`, { name: 'X', durationMinutes: 2, priceMinor: -1 })
        .expect(400);
      expect(res.body.issues).toHaveLength(3);
    });
  });

  describe('staff accounts and roles', () => {
    async function ownerWithStaffLogin() {
      const owner = await registerUser(app, 'Owner');
      const { id: bid } = await createBusiness(owner, { ownerIsStaff: false });
      const staff = await as(owner)
        .post(`/businesses/${bid}/staff`, { displayName: 'Hamza' })
        .expect(201);
      const staffId = staff.body.id as string;
      const email = `${unique('staff')}@example.com`;
      await as(owner)
        .post(`/businesses/${bid}/staff/${staffId}/account`, {
          email,
          password: 'temporary-pass-1',
        })
        .expect(201);

      const client = newClient(app);
      const login = await client
        .post(`${API}/auth/login`)
        .send({ email, password: 'temporary-pass-1' })
        .expect(200);
      const member: TestUser = {
        client,
        token: login.body.accessToken as string,
        email,
        password: 'temporary-pass-1',
      };
      return { owner, member, bid, staffId };
    }

    it('lets staff read the business but not change its catalogue', async () => {
      const { member, bid } = await ownerWithStaffLogin();
      await as(member).get(`/businesses/${bid}`).expect(200);
      await as(member).get(`/businesses/${bid}/services`).expect(200);
      await as(member)
        .post(`/businesses/${bid}/services`, { name: 'Sneaky', durationMinutes: 30, priceMinor: 0 })
        .expect(403);
      await as(member).patch(`/businesses/${bid}`, { name: 'Mine now' }).expect(403);
    });

    it('lets staff edit their own hours but nobody else’s', async () => {
      const { owner, member, bid, staffId } = await ownerWithStaffLogin();
      const other = await as(owner)
        .post(`/businesses/${bid}/staff`, { displayName: 'Zara' })
        .expect(201);
      const week = { intervals: [{ weekday: 1, start: '10:00', end: '18:00' }] };

      await as(member).put(`/businesses/${bid}/staff/${staffId}/hours`, week).expect(200);
      await as(member)
        .put(`/businesses/${bid}/staff/${other.body.id as string}/hours`, week)
        .expect(403);
    });

    it('revokes dashboard access when the staff member is deactivated', async () => {
      const { owner, member, bid, staffId } = await ownerWithStaffLogin();
      await as(member).get(`/businesses/${bid}`).expect(200);
      await as(owner).delete(`/businesses/${bid}/staff/${staffId}`).expect(204);
      await as(member).get(`/businesses/${bid}`).expect(404);
    });

    it('refuses a second login for the same staff member', async () => {
      const { owner, bid, staffId } = await ownerWithStaffLogin();
      await as(owner)
        .post(`/businesses/${bid}/staff/${staffId}/account`, {
          email: `${unique('again')}@example.com`,
          password: 'temporary-pass-2',
        })
        .expect(409);
    });
  });

  describe('working hours', () => {
    it('replaces the whole week and returns it sorted', async () => {
      const owner = await registerUser(app);
      const { id: bid } = await createBusiness(owner);
      const staff = await as(owner).get(`/businesses/${bid}/staff`);
      const staffId = staff.body[0].id as string;
      const path = `/businesses/${bid}/staff/${staffId}/hours`;

      await as(owner)
        .put(path, {
          intervals: [
            { weekday: 2, start: '09:00', end: '17:00' },
            { weekday: 1, start: '14:00', end: '18:00' },
            { weekday: 1, start: '09:00', end: '13:00' },
          ],
        })
        .expect(200);
      expect((await as(owner).get(path)).body).toEqual([
        { weekday: 1, start: '09:00', end: '13:00' },
        { weekday: 1, start: '14:00', end: '18:00' },
        { weekday: 2, start: '09:00', end: '17:00' },
      ]);

      // A second PUT replaces, not appends.
      await as(owner).put(path, { intervals: [{ weekday: 5, start: '10:00', end: '12:00' }] });
      expect((await as(owner).get(path)).body).toEqual([
        { weekday: 5, start: '10:00', end: '12:00' },
      ]);
    });

    it('rejects overlapping intervals', async () => {
      const owner = await registerUser(app);
      const { id: bid } = await createBusiness(owner);
      const staffId = (await as(owner).get(`/businesses/${bid}/staff`)).body[0].id as string;
      await as(owner)
        .put(`/businesses/${bid}/staff/${staffId}/hours`, {
          intervals: [
            { weekday: 1, start: '09:00', end: '13:00' },
            { weekday: 1, start: '12:00', end: '18:00' },
          ],
        })
        .expect(400);
    });
  });

  describe('time off', () => {
    it('lets the owner close the business and filters by date range', async () => {
      const owner = await registerUser(app);
      const { id: bid } = await createBusiness(owner);
      await as(owner)
        .post(`/businesses/${bid}/time-off`, {
          startsAt: '2027-03-23T00:00:00+05:00',
          endsAt: '2027-03-24T00:00:00+05:00',
          reason: 'Pakistan Day',
        })
        .expect(201);

      const inRange = await as(owner).get(
        `/businesses/${bid}/time-off?from=2027-03-01T00:00:00Z&to=2027-04-01T00:00:00Z`,
      );
      // Stored and returned in UTC: midnight in Karachi is 19:00 the previous day.
      expect(inRange.body).toEqual([
        expect.objectContaining({
          staffId: null,
          startsAt: '2027-03-22T19:00:00.000Z',
          reason: 'Pakistan Day',
        }),
      ]);
      const outOfRange = await as(owner).get(
        `/businesses/${bid}/time-off?from=2027-05-01T00:00:00Z`,
      );
      expect(outOfRange.body).toEqual([]);
    });
  });
});
