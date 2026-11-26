import { Test } from '@nestjs/testing';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { ConfigModule } from '@nestjs/config';
import { MongooseModule, getModelToken } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import * as bcrypt from 'bcrypt';
import {
  createTestApp,
  startMongoMemoryServer,
  stopMongoMemoryServer,
  mongooseTestModule,
} from './test-helpers';
import { AuthModule } from '../src/auth/auth.module';
import { UsersModule } from '../src/users/users.module';
import { CampaignsModule } from '../src/campaigns/campaigns.module';
import { TerminalsModule } from '../src/terminals/terminals.module';
import { User, UserSchema } from '../src/users/schemas/user.schema';
import {
  FictionalUser,
  FictionalUserSchema,
} from '../src/terminals/schemas/fictional-user.schema';
import {
  Campaign,
  CampaignSchema,
} from '../src/campaigns/schemas/campaign.schema';
import configuration from '../src/config/configuration';

describe('TerminalsModule (e2e)', () => {
  let app: NestFastifyApplication;
  let adminToken: string;
  let campaignId: string;
  let fictionalUserModel: Model<FictionalUser>;

  const contentWithLogin = {
    meta: { title: 'Secret Terminal', public: true },
    state: { local: { seen: { type: 'boolean', default: false } }, global: {} },
    login: { users: [{ username: 'robco_user', password: 'supersecret' }] },
    nodes: { start: { text: 'Access restricted', choices: [] } },
  };

  beforeAll(async () => {
    const uri = await startMongoMemoryServer();
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [configuration] }),
        mongooseTestModule(uri),
        MongooseModule.forFeature([
          { name: User.name, schema: UserSchema },
          { name: Campaign.name, schema: CampaignSchema },
          { name: FictionalUser.name, schema: FictionalUserSchema },
        ]),
        AuthModule,
        UsersModule,
        CampaignsModule,
        TerminalsModule,
      ],
    }).compile();
    app = await createTestApp(module);
    fictionalUserModel = module.get(getModelToken(FictionalUser.name));

    const userModel: Model<User> = module.get(getModelToken(User.name));
    const db = userModel.db.db;
    for (const col of ['users', 'campaigns', 'terminals', 'fictionalusers']) {
      await db.collection(col).deleteMany({});
    }
    const hash = await bcrypt.hash('pass', 12);
    await userModel.create({
      username: 'admin',
      passwordHash: hash,
      role: 'admin',
    });
    const al = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { username: 'admin', password: 'pass' },
    });
    adminToken = JSON.parse(al.body).accessToken;

    const cr = await app.inject({
      method: 'POST',
      url: '/campaigns',
      headers: { Authorization: `Bearer ${adminToken}` },
      payload: { name: 'C1', isActive: true, isPublic: true },
    });
    campaignId = JSON.parse(cr.body).id;
  });

  afterAll(async () => {
    await app.close();
    await stopMongoMemoryServer();
  });

  it('create persists fictional users and strips passwords from stored content', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/campaigns/${campaignId}/terminals`,
      headers: { Authorization: `Bearer ${adminToken}` },
      payload: contentWithLogin,
    });
    expect(res.statusCode).toBe(201);
    const { id } = JSON.parse(res.body);

    const fictUsers = await fictionalUserModel
      .find({ terminalId: new Types.ObjectId(id) })
      .lean();
    expect(fictUsers).toHaveLength(1);
    expect(fictUsers[0].username).toBe('robco_user');

    const detail = await app.inject({
      method: 'GET',
      url: `/terminals/${id}`,
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const body = JSON.parse(detail.body);
    const loginUsers = (
      body.content?.login as { users?: { password?: unknown }[] } | undefined
    )?.users;
    // usernames are present (for frontend dropdown), but no password field
    expect(loginUsers).toBeDefined();
    expect(loginUsers!.length).toBeGreaterThan(0);
    expect(loginUsers!.every((u) => u.password === undefined)).toBe(true);
  });

  it('load excludes fictional credentials', async () => {
    const cr = await app.inject({
      method: 'POST',
      url: `/campaigns/${campaignId}/terminals`,
      headers: { Authorization: `Bearer ${adminToken}` },
      payload: contentWithLogin,
    });
    const { id } = JSON.parse(cr.body);
    const res = await app.inject({
      method: 'GET',
      url: `/terminals/${id}/load`,
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const body = JSON.parse(res.body);
    const loginBlock = body.content?.login as
      | { users?: { password?: unknown }[] }
      | undefined;
    const passwords =
      loginBlock?.users?.map((u) => u.password).filter(Boolean) ?? [];
    expect(passwords).toHaveLength(0);
  });

  it('non-admin GET /terminals/:id has no fictionalUsers field', async () => {
    const userModel: Model<User> = app.get(getModelToken(User.name));
    const hash = await bcrypt.hash('pass', 12);
    await userModel.create({
      username: 'player99',
      passwordHash: hash,
      role: 'player',
    });
    const pl = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { username: 'player99', password: 'pass' },
    });
    const playerToken = JSON.parse(pl.body).accessToken;

    const cr2 = await app.inject({
      method: 'POST',
      url: `/campaigns/${campaignId}/terminals`,
      headers: { Authorization: `Bearer ${adminToken}` },
      payload: contentWithLogin,
    });
    const { id } = JSON.parse(cr2.body);

    const res = await app.inject({
      method: 'GET',
      url: `/terminals/${id}`,
      headers: { Authorization: `Bearer ${playerToken}` },
    });
    expect(JSON.parse(res.body).fictionalUsers).toBeUndefined();
  });

  it('update preserves live state value', async () => {
    const cr = await app.inject({
      method: 'POST',
      url: `/campaigns/${campaignId}/terminals`,
      headers: { Authorization: `Bearer ${adminToken}` },
      payload: {
        meta: { title: 'T' },
        state: { local: { x: { type: 'number', default: 0 } }, global: {} },
        nodes: { start: { text: '', choices: [] } },
      },
    });
    const { id } = JSON.parse(cr.body);

    await app.inject({
      method: 'POST',
      url: `/terminals/${id}/state/mutate`,
      headers: { Authorization: `Bearer ${adminToken}` },
      payload: { mutations: [{ key: 'local.x', op: 'set', value: 7 }] },
    });

    await app.inject({
      method: 'PUT',
      url: `/terminals/${id}`,
      headers: { Authorization: `Bearer ${adminToken}` },
      payload: {
        meta: { title: 'T-updated' },
        state: {
          local: {
            x: { type: 'number', default: 0 },
            y: { type: 'boolean', default: false },
          },
          global: {},
        },
        nodes: { start: { text: '', choices: [] } },
      },
    });

    const stateRes = await app.inject({
      method: 'GET',
      url: `/terminals/${id}/state`,
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const state = JSON.parse(stateRes.body);
    expect(state.x).toBe(7);
    expect(state.y).toBe(false);
  });

  it('round-trip export → import', async () => {
    const cr = await app.inject({
      method: 'POST',
      url: `/campaigns/${campaignId}/terminals`,
      headers: { Authorization: `Bearer ${adminToken}` },
      payload: {
        ...contentWithLogin,
        meta: { ...contentWithLogin.meta, hiddenId: 'secret-export' },
      },
    });
    const { id } = JSON.parse(cr.body);

    const exportRes = await app.inject({
      method: 'POST',
      url: `/terminals/${id}/export`,
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const exported = JSON.parse(exportRes.body);
    expect(
      (exported.login?.users as { username: string }[] | undefined)?.[0]
        .username,
    ).toBe('robco_user');
    expect(exported.meta).toHaveProperty('hiddenId', 'secret-export');
    expect(exported.meta).not.toHaveProperty('id');

    // Import into a fresh campaign to avoid hiddenId uniqueness conflict with the source terminal
    const campRes = await app.inject({
      method: 'POST',
      url: '/campaigns',
      headers: { Authorization: `Bearer ${adminToken}` },
      payload: { name: 'ImportTarget', isActive: true, isPublic: true },
    });
    const importCampaignId = JSON.parse(campRes.body).id;
    const importRes = await app.inject({
      method: 'POST',
      url: `/campaigns/${importCampaignId}/terminals/import`,
      headers: { Authorization: `Bearer ${adminToken}` },
      payload: exported,
    });
    expect(importRes.statusCode).toBe(201);
  });

  it('POST with content.meta.id is rejected with 400', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/campaigns/${campaignId}/terminals`,
      headers: { Authorization: `Bearer ${adminToken}` },
      payload: {
        meta: { title: 'T', id: 'client-supplied-id' },
        state: { local: {}, global: {} },
        nodes: { start: { text: '', choices: [] } },
      },
    });
    expect(res.statusCode).toBe(400);
  });

  it('GET /terminals/:id injects content.meta.id == top-level id and preserves hiddenId', async () => {
    const cr = await app.inject({
      method: 'POST',
      url: `/campaigns/${campaignId}/terminals`,
      headers: { Authorization: `Bearer ${adminToken}` },
      payload: {
        meta: { title: 'T', hiddenId: 'inject-detail' },
        state: { local: {}, global: {} },
        nodes: { start: { text: '', choices: [] } },
      },
    });
    const { id } = JSON.parse(cr.body);

    const detail = await app.inject({
      method: 'GET',
      url: `/terminals/${id}`,
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const detailBody = JSON.parse(detail.body);
    expect(detailBody.id).toBe(id);
    expect(detailBody.content.meta.id).toBe(id);
    expect(detailBody.content.meta.hiddenId).toBe('inject-detail');

    const load = await app.inject({
      method: 'GET',
      url: `/terminals/${id}/load`,
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const loadBody = JSON.parse(load.body);
    expect(loadBody.content.meta.id).toBe(id);
    expect(loadBody.content.meta.hiddenId).toBe('inject-detail');
  });

  it('fictional login validates plaintext password', async () => {
    const cr = await app.inject({
      method: 'POST',
      url: `/campaigns/${campaignId}/terminals`,
      headers: { Authorization: `Bearer ${adminToken}` },
      payload: contentWithLogin,
    });
    const { id } = JSON.parse(cr.body);

    const ok = await app.inject({
      method: 'POST',
      url: `/terminals/${id}/fictional-login`,
      payload: { username: 'robco_user', password: 'supersecret' },
    });
    expect(ok.statusCode).toBe(200);
    expect(JSON.parse(ok.body).ok).toBe(true);

    const fail = await app.inject({
      method: 'POST',
      url: `/terminals/${id}/fictional-login`,
      payload: { username: 'robco_user', password: 'wrong' },
    });
    expect(fail.statusCode).toBe(401);
  });

  describe('PUT /terminals/:id password-preserving reconcile', () => {
    async function createTerminalWithUser(password = 'robco123') {
      const cr = await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: {
          meta: { title: 'Reconcile T', public: true },
          state: { local: {}, global: {} },
          login: { users: [{ username: 'tecnico', password }] },
          nodes: { start: { text: '', choices: [] } },
        },
      });
      return JSON.parse(cr.body).id as string;
    }

    it('2.1 update returns an envelope with password-free content and fictionalUsers for admin', async () => {
      const id = await createTerminalWithUser();

      const res = await app.inject({
        method: 'PUT',
        url: `/terminals/${id}`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: {
          meta: { title: 'Reconcile T updated' },
          state: { local: {}, global: {} },
          login: { users: [{ username: 'tecnico', password: 'robco123' }] },
          nodes: { start: { text: '', choices: [] } },
        },
      });
      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);

      expect(body.isPublic).toBeUndefined();
      expect(body.viewCount).toBeUndefined();
      expect(body.content).toBeDefined();
      const loginUsers = body.content.login?.users as
        | { username: string; password?: unknown }[]
        | undefined;
      expect(loginUsers?.[0]?.username).toBe('tecnico');
      expect(loginUsers?.[0]?.password).toBeUndefined();
      expect(body.fictionalUsers).toEqual([
        { username: 'tecnico', password: 'robco123' },
      ]);
    });

    it('2.2 updating with a non-empty password persists it', async () => {
      const id = await createTerminalWithUser('old');

      const res = await app.inject({
        method: 'PUT',
        url: `/terminals/${id}`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: {
          meta: { title: 'Reconcile T', public: true },
          state: { local: {}, global: {} },
          login: { users: [{ username: 'tecnico', password: 'robco123' }] },
          nodes: { start: { text: '', choices: [] } },
        },
      });
      expect(res.statusCode).toBe(200);

      const login = await app.inject({
        method: 'POST',
        url: `/terminals/${id}/fictional-login`,
        payload: { username: 'tecnico', password: 'robco123' },
      });
      expect(login.statusCode).toBe(200);

      const detail = await app.inject({
        method: 'GET',
        url: `/terminals/${id}`,
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(JSON.parse(detail.body).fictionalUsers).toEqual([
        { username: 'tecnico', password: 'robco123' },
      ]);
    });

    it('2.3 empty/omitted password for an existing user preserves the stored password (200, no error)', async () => {
      const id = await createTerminalWithUser('robco123');

      const withEmpty = await app.inject({
        method: 'PUT',
        url: `/terminals/${id}`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: {
          meta: { title: 'Reconcile T', public: true },
          state: { local: {}, global: {} },
          login: { users: [{ username: 'tecnico', password: '' }] },
          nodes: { start: { text: '', choices: [] } },
        },
      });
      expect(withEmpty.statusCode).toBe(200);
      expect(JSON.parse(withEmpty.body).fictionalUsers).toEqual([
        { username: 'tecnico', password: 'robco123' },
      ]);

      const withOmitted = await app.inject({
        method: 'PUT',
        url: `/terminals/${id}`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: {
          meta: { title: 'Reconcile T', public: true },
          state: { local: {}, global: {} },
          login: { users: [{ username: 'tecnico' }] },
          nodes: { start: { text: '', choices: [] } },
        },
      });
      expect(withOmitted.statusCode).toBe(200);
      expect(JSON.parse(withOmitted.body).fictionalUsers).toEqual([
        { username: 'tecnico', password: 'robco123' },
      ]);
    });

    it('2.4 a brand-new username with an empty password returns 400 (update and create/import)', async () => {
      const id = await createTerminalWithUser();

      const updateRes = await app.inject({
        method: 'PUT',
        url: `/terminals/${id}`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: {
          meta: { title: 'Reconcile T', public: true },
          state: { local: {}, global: {} },
          login: {
            users: [
              { username: 'tecnico', password: 'robco123' },
              { username: 'nuovo', password: '' },
            ],
          },
          nodes: { start: { text: '', choices: [] } },
        },
      });
      expect(updateRes.statusCode).toBe(400);

      const createRes = await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: {
          meta: { title: 'Brand new blank' },
          state: { local: {}, global: {} },
          login: { users: [{ username: 'nuovo', password: '' }] },
          nodes: { start: { text: '', choices: [] } },
        },
      });
      expect(createRes.statusCode).toBe(400);
    });

    it('2.5 dropping a username removes its credential; remaining users unaffected', async () => {
      const cr = await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: {
          meta: { title: 'Multi user T' },
          state: { local: {}, global: {} },
          login: {
            users: [
              { username: 'tecnico', password: 'robco123' },
              { username: 'ospite', password: 'guest' },
            ],
          },
          nodes: { start: { text: '', choices: [] } },
        },
      });
      const { id } = JSON.parse(cr.body);

      const res = await app.inject({
        method: 'PUT',
        url: `/terminals/${id}`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: {
          meta: { title: 'Multi user T' },
          state: { local: {}, global: {} },
          login: { users: [{ username: 'tecnico', password: 'robco123' }] },
          nodes: { start: { text: '', choices: [] } },
        },
      });
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body).fictionalUsers).toEqual([
        { username: 'tecnico', password: 'robco123' },
      ]);
    });
  });

  describe('by-hidden-id slug lookup', () => {
    let privateCampaignId: string;
    let campaign2Id: string;

    const basePayload = (hiddenId: string, pub?: boolean) => ({
      meta: {
        title: 'T',
        hiddenId,
        ...(pub !== undefined ? { public: pub } : {}),
      },
      state: { local: {}, global: {} },
      nodes: { start: { text: '', choices: [] } },
    });

    beforeAll(async () => {
      const cr1 = await app.inject({
        method: 'POST',
        url: '/campaigns',
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: { name: 'Private', isActive: false, isPublic: false },
      });
      privateCampaignId = JSON.parse(cr1.body).id;

      const cr2 = await app.inject({
        method: 'POST',
        url: '/campaigns',
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: { name: 'C2', isActive: true, isPublic: true },
      });
      campaign2Id = JSON.parse(cr2.body).id;
    });

    it('4.1 authorized caller resolves non-public terminal by hiddenId → 200, with injected meta.id', async () => {
      const cr = await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: basePayload('lookup-hidden', false),
      });
      const { id: terminalId } = JSON.parse(cr.body);

      const res = await app.inject({
        method: 'GET',
        url: `/campaigns/${campaignId}/terminals/by-hidden-id/lookup-hidden`,
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body).toHaveProperty('content');
      expect(body).toHaveProperty('localState');
      expect(body).toHaveProperty('globalState');
      expect(body.content.meta.id).toBe(terminalId);
      expect(body.content.meta.hiddenId).toBe('lookup-hidden');
    });

    it('4.2 meta.public === true → 404', async () => {
      await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: basePayload('lookup-public', true),
      });
      const res = await app.inject({
        method: 'GET',
        url: `/campaigns/${campaignId}/terminals/by-hidden-id/lookup-public`,
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(res.statusCode).toBe(404);
    });

    it('4.3 absent meta.public treated as non-public → 200', async () => {
      await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: basePayload('lookup-no-flag'),
      });
      const res = await app.inject({
        method: 'GET',
        url: `/campaigns/${campaignId}/terminals/by-hidden-id/lookup-no-flag`,
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(res.statusCode).toBe(200);
    });

    it('4.4 unknown hiddenId → 404', async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/campaigns/${campaignId}/terminals/by-hidden-id/does-not-exist`,
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(res.statusCode).toBe(404);
    });

    it('4.5 anonymous caller on private campaign → 404', async () => {
      await app.inject({
        method: 'POST',
        url: `/campaigns/${privateCampaignId}/terminals`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: basePayload('vault-101'),
      });
      const res = await app.inject({
        method: 'GET',
        url: `/campaigns/${privateCampaignId}/terminals/by-hidden-id/vault-101`,
      });
      expect(res.statusCode).toBe(404);
    });

    it('4.6 duplicate hiddenId on create within same campaign → 409', async () => {
      const payload = basePayload('dup-test');
      const first = await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload,
      });
      expect(first.statusCode).toBe(201);
      const second = await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload,
      });
      expect(second.statusCode).toBe(409);
    });

    it('4.7 duplicate hiddenId on import within same campaign → 409', async () => {
      const payload = basePayload('dup-import');
      const first = await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals/import`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload,
      });
      expect(first.statusCode).toBe(201);
      const second = await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals/import`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload,
      });
      expect(second.statusCode).toBe(409);
    });

    it('4.7a multiple terminals without hiddenId allowed in same campaign → 201/201', async () => {
      const noSlug = {
        meta: { title: 'no-slug-1' },
        state: { local: {}, global: {} },
        nodes: { start: { text: '', choices: [] } },
      };
      const r1 = await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: noSlug,
      });
      expect(r1.statusCode).toBe(201);
      const r2 = await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: { ...noSlug, meta: { title: 'no-slug-2' } },
      });
      expect(r2.statusCode).toBe(201);
    });

    it('4.7b terminal without hiddenId still gets meta.id injected; meta.hiddenId absent', async () => {
      const cr = await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: {
          meta: { title: 'no-slug-detail' },
          state: { local: {}, global: {} },
          nodes: { start: { text: '', choices: [] } },
        },
      });
      const { id } = JSON.parse(cr.body);

      const detail = await app.inject({
        method: 'GET',
        url: `/terminals/${id}`,
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const detailBody = JSON.parse(detail.body);
      expect(detailBody.content.meta.id).toBe(id);
      expect(detailBody.content.meta.hiddenId).toBeUndefined();

      const load = await app.inject({
        method: 'GET',
        url: `/terminals/${id}/load`,
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const loadBody = JSON.parse(load.body);
      expect(loadBody.content.meta.id).toBe(id);
      expect(loadBody.content.meta.hiddenId).toBeUndefined();
    });

    it('4.8 same hiddenId allowed across different campaigns → 201', async () => {
      const payload = basePayload('cross-camp');
      const r1 = await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload,
      });
      expect(r1.statusCode).toBe(201);
      const r2 = await app.inject({
        method: 'POST',
        url: `/campaigns/${campaign2Id}/terminals`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload,
      });
      expect(r2.statusCode).toBe(201);
    });

    it('4.9 duplicate hiddenId on update → 409', async () => {
      const p1 = basePayload('dup-update-a');
      const r1 = await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: p1,
      });
      expect(r1.statusCode).toBe(201);

      const r2 = await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: basePayload('dup-update-b'),
      });
      expect(r2.statusCode).toBe(201);
      const { id: t2Id } = JSON.parse(r2.body);

      const update = await app.inject({
        method: 'PUT',
        url: `/terminals/${t2Id}`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: {
          ...basePayload('dup-update-a'),
          meta: { title: 'T2-updated', hiddenId: 'dup-update-a' },
        },
      });
      expect(update.statusCode).toBe(409);
    });
  });

  describe('state variable declaration validation', () => {
    const withEnumNoValues = {
      meta: { title: 'Bad Enum' },
      state: { local: { mood: { type: 'enum', default: 'calm' } } },
      nodes: {},
    };

    const withEnumAndValues = {
      meta: { title: 'Good Enum' },
      state: {
        local: {
          mood: { type: 'enum', values: ['calm', 'panicked'], default: 'calm' },
        },
      },
      nodes: {},
    };

    const withInvalidType = {
      meta: { title: 'Bad Type' },
      state: { local: { x: { type: 'date', default: null } } },
      nodes: {},
    };

    it('5.1a enum without values → 400 on create', async () => {
      const res = await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: withEnumNoValues,
      });
      expect(res.statusCode).toBe(400);
    });

    it('5.1b enum without values → 400 on import', async () => {
      const res = await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals/import`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: withEnumNoValues,
      });
      expect(res.statusCode).toBe(400);
    });

    it('5.1c enum without values → 400 on update', async () => {
      const cr = await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: withEnumAndValues,
      });
      expect(cr.statusCode).toBe(201);
      const { id } = JSON.parse(cr.body);

      const res = await app.inject({
        method: 'PUT',
        url: `/terminals/${id}`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: withEnumNoValues,
      });
      expect(res.statusCode).toBe(400);
    });

    it('5.1d enum with non-empty values → 201', async () => {
      const res = await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: withEnumAndValues,
      });
      expect(res.statusCode).toBe(201);
    });

    it('5.1e invalid type → 400', async () => {
      const res = await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: withInvalidType,
      });
      expect(res.statusCode).toBe(400);
    });
  });

  describe('node graph integrity validation', () => {
    const validNodes = {
      start: { text: 'Hello', choices: [{ text: 'Go', target: 'end' }] },
      end: { text: 'Bye', choices: [] },
    };

    const danglingChoiceNodes = {
      start: {
        text: 'Hello',
        choices: [{ text: 'Go', target: 'missing_node' }],
      },
    };

    const danglingVariantChoiceNodes = {
      start: {
        text: 'Hello',
        variants: [{ choices: [{ text: 'Option', target: 'ghost_node' }] }],
      },
    };

    it('3.1 POST with dangling choices[].target → 400 naming the target', async () => {
      const res = await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: {
          meta: { title: 'Bad Graph' },
          nodes: danglingChoiceNodes,
        },
      });
      expect(res.statusCode).toBe(400);
      expect(res.body).toContain('missing_node');
    });

    it('3.2 POST with dangling variants[].choices[].target → 400', async () => {
      const res = await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: {
          meta: { title: 'Bad Variant Graph' },
          nodes: danglingVariantChoiceNodes,
        },
      });
      expect(res.statusCode).toBe(400);
      expect(res.body).toContain('ghost_node');
    });

    it('3.3 POST with all targets valid → 201 (regression guard)', async () => {
      const res = await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: { meta: { title: 'Valid Graph' }, nodes: validNodes },
      });
      expect(res.statusCode).toBe(201);
    });

    it('3.3b PUT with dangling target → 400', async () => {
      const cr = await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: { meta: { title: 'Valid Graph for PUT' }, nodes: validNodes },
      });
      const { id } = JSON.parse(cr.body);

      const res = await app.inject({
        method: 'PUT',
        url: `/terminals/${id}`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: {
          meta: { title: 'Updated Bad Graph' },
          nodes: danglingChoiceNodes,
        },
      });
      expect(res.statusCode).toBe(400);
      expect(res.body).toContain('missing_node');
    });
  });

  describe('login block contract on load', () => {
    it('3.4 load terminal with fictional users → content.login.users has {username} objects, no password', async () => {
      const cr = await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: {
          meta: { title: 'Login Terminal', public: true },
          login: {
            users: [
              { username: 'alice', password: 'secret1' },
              { username: 'bob', password: 'secret2' },
            ],
          },
          nodes: {},
        },
      });
      const { id } = JSON.parse(cr.body);

      const res = await app.inject({
        method: 'GET',
        url: `/terminals/${id}/load`,
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      const loginUsers = body.content?.login?.users as
        | { username?: string; password?: unknown }[]
        | undefined;
      expect(loginUsers).toBeDefined();
      expect(loginUsers!.length).toBe(2);
      expect(loginUsers!.map((u) => u.username).sort()).toEqual([
        'alice',
        'bob',
      ]);
      expect(loginUsers!.every((u) => u.password === undefined)).toBe(true);
    });

    it('3.5 load terminal with no fictional users → no login key in content', async () => {
      const cr = await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: {
          meta: { title: 'No Login Terminal', public: true },
          nodes: {},
        },
      });
      const { id } = JSON.parse(cr.body);

      const res = await app.inject({
        method: 'GET',
        url: `/terminals/${id}/load`,
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.content).not.toHaveProperty('login');
    });

    it('3.6 by-hidden-id for terminal with fictional users → same login.users contract', async () => {
      const cr = await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: {
          meta: {
            title: 'Hidden Login Terminal',
            hiddenId: 'login-slug',
            public: false,
          },
          login: { users: [{ username: 'carol', password: 'pw' }] },
          nodes: {},
        },
      });
      expect(cr.statusCode).toBe(201);

      const res = await app.inject({
        method: 'GET',
        url: `/campaigns/${campaignId}/terminals/by-hidden-id/login-slug`,
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      const loginUsers = body.content?.login?.users as
        | { username?: string; password?: unknown }[]
        | undefined;
      expect(loginUsers).toBeDefined();
      expect(loginUsers![0].username).toBe('carol');
      expect(loginUsers![0].password).toBeUndefined();
    });
  });

  describe('optional / partial state', () => {
    it('5.3a create with no state block → 201, local state = {}', async () => {
      const res = await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: { meta: { title: 'No State' }, nodes: {} },
      });
      expect(res.statusCode).toBe(201);
      const { id } = JSON.parse(res.body);

      const stateRes = await app.inject({
        method: 'GET',
        url: `/terminals/${id}/state`,
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(stateRes.statusCode).toBe(200);
      expect(JSON.parse(stateRes.body)).toEqual({});
    });

    it('5.3b create with only state.local → 201', async () => {
      const res = await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: {
          meta: { title: 'Local Only' },
          state: { local: { foo: { type: 'boolean', default: false } } },
          nodes: {},
        },
      });
      expect(res.statusCode).toBe(201);
    });

    it('5.3c create with only state.global → 201, local state = {}', async () => {
      const res = await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: {
          meta: { title: 'Global Only' },
          state: { global: { omega: { type: 'number', default: 0 } } },
          nodes: {},
        },
      });
      expect(res.statusCode).toBe(201);
      const { id } = JSON.parse(res.body);

      const stateRes = await app.inject({
        method: 'GET',
        url: `/terminals/${id}/state`,
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(JSON.parse(stateRes.body)).toEqual({});
    });

    it('5.3d export → import round-trip of a stateless terminal succeeds', async () => {
      const cr = await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: { meta: { title: 'Stateless' }, nodes: { s: { text: 'hi' } } },
      });
      expect(cr.statusCode).toBe(201);
      const { id } = JSON.parse(cr.body);

      const exportRes = await app.inject({
        method: 'POST',
        url: `/terminals/${id}/export`,
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(exportRes.statusCode).toBe(201);
      const exported = JSON.parse(exportRes.body);

      const campRes = await app.inject({
        method: 'POST',
        url: '/campaigns',
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: {
          name: 'StatelessImportTarget',
          isActive: true,
          isPublic: true,
        },
      });
      const importCampaignId = JSON.parse(campRes.body).id;

      const importRes = await app.inject({
        method: 'POST',
        url: `/campaigns/${importCampaignId}/terminals/import`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: exported,
      });
      expect(importRes.statusCode).toBe(201);
    });
  });

  describe('login.gateOnBoot round-trip through persistence', () => {
    it('6.1 create with gateOnBoot:false + users → persisted & served flag, password stripped', async () => {
      const cr = await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: {
          meta: { title: 'Gate Off', public: true },
          login: {
            gateOnBoot: false,
            users: [{ username: 'tec', password: 'robco123' }],
          },
          nodes: { start: { text: 'ok', choices: [] } },
        },
      });
      expect(cr.statusCode).toBe(201);
      const { id } = JSON.parse(cr.body);

      // Fictional password kept out-of-band
      const fictUsers = await fictionalUserModel
        .find({ terminalId: new Types.ObjectId(id) })
        .lean();
      expect(fictUsers).toEqual([
        expect.objectContaining({ username: 'tec', password: 'robco123' }),
      ]);

      // Detail carries gateOnBoot, no password
      const detail = await app.inject({
        method: 'GET',
        url: `/terminals/${id}`,
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const dBody = JSON.parse(detail.body);
      expect(dBody.content.login.gateOnBoot).toBe(false);
      expect(dBody.content.login.users).toEqual([{ username: 'tec' }]);

      // load carries gateOnBoot, no password
      const load = await app.inject({
        method: 'GET',
        url: `/terminals/${id}/load`,
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const lBody = JSON.parse(load.body);
      expect(lBody.content.login.gateOnBoot).toBe(false);
      expect(
        (lBody.content.login.users as { password?: unknown }[]).every(
          (u) => u.password === undefined,
        ),
      ).toBe(true);
    });

    it('6.2 create with gateOnBoot:true persists true', async () => {
      const cr = await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: {
          meta: { title: 'Gate On', public: true },
          login: {
            gateOnBoot: true,
            users: [{ username: 'tec', password: 'robco123' }],
          },
          nodes: { start: { text: 'ok', choices: [] } },
        },
      });
      const { id } = JSON.parse(cr.body);
      const load = await app.inject({
        method: 'GET',
        url: `/terminals/${id}/load`,
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(JSON.parse(load.body).content.login.gateOnBoot).toBe(true);
    });

    it('6.3 omitted gateOnBoot is not materialised in served content', async () => {
      const cr = await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: {
          meta: { title: 'No Gate Key', public: true },
          login: { users: [{ username: 'tec', password: 'robco123' }] },
          nodes: { start: { text: 'ok', choices: [] } },
        },
      });
      const { id } = JSON.parse(cr.body);
      const load = await app.inject({
        method: 'GET',
        url: `/terminals/${id}/load`,
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const login = JSON.parse(load.body).content.login;
      expect(login).toHaveProperty('users');
      expect(login).not.toHaveProperty('gateOnBoot');
    });

    it('6.4 gateOnBoot without users → no login key served, no 500', async () => {
      const cr = await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: {
          meta: { title: 'Gate No Users', public: true },
          login: { gateOnBoot: false, users: [] },
          nodes: { start: { text: 'ok', choices: [] } },
        },
      });
      expect(cr.statusCode).toBe(201);
      const { id } = JSON.parse(cr.body);
      const load = await app.inject({
        method: 'GET',
        url: `/terminals/${id}/load`,
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(load.statusCode).toBe(200);
      expect(JSON.parse(load.body).content).not.toHaveProperty('login');
    });

    it('6.5 non-boolean gateOnBoot → 400', async () => {
      const cr = await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: {
          meta: { title: 'Bad Gate', public: true },
          login: {
            gateOnBoot: 'yes',
            users: [{ username: 'tec', password: 'robco123' }],
          },
          nodes: { start: { text: 'ok', choices: [] } },
        },
      });
      expect(cr.statusCode).toBe(400);
    });

    it('6.6 update flips gateOnBoot to false while preserving stored passwords', async () => {
      const cr = await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: {
          meta: { title: 'Flip Gate', public: true },
          login: { users: [{ username: 'tec', password: 'robco123' }] },
          nodes: { start: { text: 'ok', choices: [] } },
        },
      });
      const { id } = JSON.parse(cr.body);

      const upd = await app.inject({
        method: 'PUT',
        url: `/terminals/${id}`,
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: {
          meta: { title: 'Flip Gate', public: true },
          // blank password → password-preserving reconcile keeps stored one
          login: { gateOnBoot: false, users: [{ username: 'tec' }] },
          nodes: { start: { text: 'ok', choices: [] } },
        },
      });
      expect(upd.statusCode).toBe(200);
      const uBody = JSON.parse(upd.body);
      expect(uBody.content.login.gateOnBoot).toBe(false);
      expect(uBody.fictionalUsers).toEqual([
        { username: 'tec', password: 'robco123' },
      ]);

      // fictional-login still works with the preserved password
      const login = await app.inject({
        method: 'POST',
        url: `/terminals/${id}/fictional-login`,
        payload: { username: 'tec', password: 'robco123' },
      });
      expect(login.statusCode).toBe(200);
    });
  });
});

describe('Terminal viewCount (e2e)', () => {
  async function bootstrap(countAdminViews: boolean) {
    process.env.TERMINAL_COUNT_ADMIN_VIEWS = countAdminViews ? 'true' : 'false';

    const uri = await startMongoMemoryServer();
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [configuration],
          ignoreEnvFile: true,
        }),
        mongooseTestModule(uri),
        MongooseModule.forFeature([
          { name: User.name, schema: UserSchema },
          { name: Campaign.name, schema: CampaignSchema },
        ]),
        AuthModule,
        UsersModule,
        CampaignsModule,
        TerminalsModule,
      ],
    }).compile();

    const app = await createTestApp(module);
    const userModel: Model<User> = module.get(getModelToken(User.name));
    const campaignModel: Model<Campaign> = module.get(
      getModelToken(Campaign.name),
    );

    const hash = await bcrypt.hash('pass', 12);
    await userModel.create({
      username: 'admin',
      passwordHash: hash,
      role: 'admin',
    });
    await userModel.create({
      username: 'player',
      passwordHash: hash,
      role: 'player',
    });
    const al = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { username: 'admin', password: 'pass' },
    });
    const adminToken = JSON.parse(al.body).accessToken;
    const pl = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { username: 'player', password: 'pass' },
    });
    const playerToken = JSON.parse(pl.body).accessToken;

    // Active + public so anonymous and players can load its terminals.
    const campaign = await campaignModel.create({
      name: 'C',
      isActive: true,
      isPublic: true,
    });
    const campaignId = String(campaign._id);

    const t = await app.inject({
      method: 'POST',
      url: `/campaigns/${campaignId}/terminals`,
      headers: { Authorization: `Bearer ${adminToken}` },
      payload: { meta: { title: 'Visible', public: true }, nodes: {} },
    });
    const terminalId = JSON.parse(t.body).id;

    const h = await app.inject({
      method: 'POST',
      url: `/campaigns/${campaignId}/terminals`,
      headers: { Authorization: `Bearer ${adminToken}` },
      payload: {
        meta: { title: 'Hidden', hiddenId: 'vault-101', public: false },
        nodes: {},
      },
    });
    const hiddenTerminalId = JSON.parse(h.body).id;

    return {
      app,
      adminToken,
      playerToken,
      campaignId,
      terminalId,
      hiddenTerminalId,
    };
  }

  type Ctx = Awaited<ReturnType<typeof bootstrap>>;

  async function viewCountOf(ctx: Ctx, terminalId: string): Promise<number> {
    const res = await ctx.app.inject({
      method: 'GET',
      url: `/campaigns/${ctx.campaignId}/terminals`,
      headers: { Authorization: `Bearer ${ctx.adminToken}` },
    });
    const list = JSON.parse(res.body) as { id: string; viewCount: number }[];
    return list.find((x) => x.id === terminalId)!.viewCount;
  }

  describe('admin views NOT counted (flag false / default)', () => {
    let ctx: Ctx;
    beforeAll(async () => {
      ctx = await bootstrap(false);
    });
    afterAll(async () => {
      await ctx.app.close();
      await stopMongoMemoryServer();
    });

    it('new terminal reports viewCount 0 in the list', async () => {
      expect(await viewCountOf(ctx, ctx.terminalId)).toBe(0);
      expect(await viewCountOf(ctx, ctx.hiddenTerminalId)).toBe(0);
    });

    it('player load by id increments viewCount', async () => {
      const before = await viewCountOf(ctx, ctx.terminalId);
      const res = await ctx.app.inject({
        method: 'GET',
        url: `/terminals/${ctx.terminalId}/load`,
        headers: { Authorization: `Bearer ${ctx.playerToken}` },
      });
      expect(res.statusCode).toBe(200);
      expect(await viewCountOf(ctx, ctx.terminalId)).toBe(before + 1);
    });

    it('anonymous load by hiddenId increments viewCount', async () => {
      const before = await viewCountOf(ctx, ctx.hiddenTerminalId);
      const res = await ctx.app.inject({
        method: 'GET',
        url: `/campaigns/${ctx.campaignId}/terminals/by-hidden-id/vault-101`,
      });
      expect(res.statusCode).toBe(200);
      expect(await viewCountOf(ctx, ctx.hiddenTerminalId)).toBe(before + 1);
    });

    it('admin load by id does NOT increment when flag is false', async () => {
      const before = await viewCountOf(ctx, ctx.terminalId);
      const res = await ctx.app.inject({
        method: 'GET',
        url: `/terminals/${ctx.terminalId}/load`,
        headers: { Authorization: `Bearer ${ctx.adminToken}` },
      });
      expect(res.statusCode).toBe(200);
      expect(await viewCountOf(ctx, ctx.terminalId)).toBe(before);
    });

    it('admin load by hiddenId does NOT increment when flag is false', async () => {
      const before = await viewCountOf(ctx, ctx.hiddenTerminalId);
      const res = await ctx.app.inject({
        method: 'GET',
        url: `/campaigns/${ctx.campaignId}/terminals/by-hidden-id/vault-101`,
        headers: { Authorization: `Bearer ${ctx.adminToken}` },
      });
      expect(res.statusCode).toBe(200);
      expect(await viewCountOf(ctx, ctx.hiddenTerminalId)).toBe(before);
    });

    it('GET /terminals/:id detail does NOT increment viewCount', async () => {
      const before = await viewCountOf(ctx, ctx.terminalId);
      const res = await ctx.app.inject({
        method: 'GET',
        url: `/terminals/${ctx.terminalId}`,
        headers: { Authorization: `Bearer ${ctx.playerToken}` },
      });
      expect(res.statusCode).toBe(200);
      expect(await viewCountOf(ctx, ctx.terminalId)).toBe(before);
    });
  });

  describe('admin views counted (flag true)', () => {
    let ctx: Ctx;
    beforeAll(async () => {
      ctx = await bootstrap(true);
    });
    afterAll(async () => {
      await ctx.app.close();
      await stopMongoMemoryServer();
      delete process.env.TERMINAL_COUNT_ADMIN_VIEWS;
    });

    it('admin load by id increments when flag is true', async () => {
      const before = await viewCountOf(ctx, ctx.terminalId);
      const res = await ctx.app.inject({
        method: 'GET',
        url: `/terminals/${ctx.terminalId}/load`,
        headers: { Authorization: `Bearer ${ctx.adminToken}` },
      });
      expect(res.statusCode).toBe(200);
      expect(await viewCountOf(ctx, ctx.terminalId)).toBe(before + 1);
    });

    it('admin load by hiddenId increments when flag is true', async () => {
      const before = await viewCountOf(ctx, ctx.hiddenTerminalId);
      const res = await ctx.app.inject({
        method: 'GET',
        url: `/campaigns/${ctx.campaignId}/terminals/by-hidden-id/vault-101`,
        headers: { Authorization: `Bearer ${ctx.adminToken}` },
      });
      expect(res.statusCode).toBe(200);
      expect(await viewCountOf(ctx, ctx.hiddenTerminalId)).toBe(before + 1);
    });
  });
});

/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access */
describe('Terminal unlock lifecycle (e2e)', () => {
  let app: NestFastifyApplication;
  let userModel: Model<User>;
  let adminToken: string;
  let playerToken: string;
  let playerId: string;
  let campaignId: string;
  let publicTerminalId: string;
  let privateTerminalId: string;

  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  beforeAll(async () => {
    const uri = await startMongoMemoryServer();
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [configuration] }),
        mongooseTestModule(uri),
        MongooseModule.forFeature([
          { name: User.name, schema: UserSchema },
          { name: FictionalUser.name, schema: FictionalUserSchema },
          { name: Campaign.name, schema: CampaignSchema },
        ]),
        AuthModule,
        UsersModule,
        CampaignsModule,
        TerminalsModule,
      ],
    }).compile();
    app = await createTestApp(module);
    userModel = module.get(getModelToken(User.name));

    const hash = await bcrypt.hash('pass', 12);
    await userModel.create({
      username: 'admin',
      passwordHash: hash,
      role: 'admin',
    });
    await userModel.create({
      username: 'player',
      passwordHash: hash,
      role: 'player',
    });

    const al = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { username: 'admin', password: 'pass' },
    });
    adminToken = JSON.parse(al.body).accessToken;
    const pl = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { username: 'player', password: 'pass' },
    });
    playerToken = JSON.parse(pl.body).accessToken;
    const me = await app.inject({
      method: 'GET',
      url: '/auth/me',
      headers: auth(playerToken),
    });
    playerId = JSON.parse(me.body).id;

    const cr = await app.inject({
      method: 'POST',
      url: '/campaigns',
      headers: auth(adminToken),
      payload: { name: 'C', isActive: true, isPublic: true },
    });
    campaignId = JSON.parse(cr.body).id;

    const t1 = await app.inject({
      method: 'POST',
      url: `/campaigns/${campaignId}/terminals`,
      headers: auth(adminToken),
      payload: { meta: { title: 'Public T', public: true }, nodes: {} },
    });
    publicTerminalId = JSON.parse(t1.body).id;

    const t2 = await app.inject({
      method: 'POST',
      url: `/campaigns/${campaignId}/terminals`,
      headers: auth(adminToken),
      payload: {
        meta: { title: 'Private T', hiddenId: 'secret-slug', public: false },
        nodes: {},
      },
    });
    privateTerminalId = JSON.parse(t2.body).id;
  });

  afterAll(async () => {
    await app.close();
    await stopMongoMemoryServer();
  });

  it('player sees only public terminal before resolving hidden one', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/campaigns/${campaignId}/terminals`,
      headers: auth(playerToken),
    });
    const list = JSON.parse(res.body) as { id: string }[];
    expect(list.map((t) => t.id)).toContain(publicTerminalId);
    expect(list.map((t) => t.id)).not.toContain(privateTerminalId);
  });

  it('player resolves hidden terminal via by-hidden-id → 200 and unlock recorded', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/campaigns/${campaignId}/terminals/by-hidden-id/secret-slug`,
      headers: auth(playerToken),
    });
    expect(res.statusCode).toBe(200);

    const userDoc = await userModel.findById(playerId).lean();
    const unlocks: string[] =
      userDoc!.unlockedHiddenIds?.get?.(campaignId) ??
      (userDoc!.unlockedHiddenIds as unknown as Record<string, string[]>)?.[
        campaignId
      ] ??
      [];
    expect(unlocks).toContain('secret-slug');
  });

  it('player sees private terminal in list after unlock', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/campaigns/${campaignId}/terminals`,
      headers: auth(playerToken),
    });
    const list = JSON.parse(res.body) as { id: string }[];
    expect(list.map((t) => t.id)).toContain(privateTerminalId);
  });

  it('player can load private terminal directly by id after unlock', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/terminals/${privateTerminalId}/load`,
      headers: auth(playerToken),
    });
    expect(res.statusCode).toBe(200);
  });

  it('admin deletes private terminal → it disappears from list and unlock entry is removed', async () => {
    await app.inject({
      method: 'DELETE',
      url: `/terminals/${privateTerminalId}`,
      headers: auth(adminToken),
    });

    const res = await app.inject({
      method: 'GET',
      url: `/campaigns/${campaignId}/terminals`,
      headers: auth(playerToken),
    });
    const list = JSON.parse(res.body) as { id: string }[];
    expect(list.map((t) => t.id)).not.toContain(privateTerminalId);

    const userDoc = await userModel.findById(playerId).lean();
    const unlocks: string[] =
      userDoc!.unlockedHiddenIds?.get?.(campaignId) ??
      (userDoc!.unlockedHiddenIds as unknown as Record<string, string[]>)?.[
        campaignId
      ] ??
      [];
    expect(unlocks ?? []).not.toContain('secret-slug');
  });
});

describe('/auth/me self-heal lastCampaignId (e2e)', () => {
  let app: NestFastifyApplication;
  let userModel: Model<User>;
  let playerToken: string;
  let playerId: string;
  let adminToken: string;

  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  beforeAll(async () => {
    const uri = await startMongoMemoryServer();
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [configuration] }),
        mongooseTestModule(uri),
        MongooseModule.forFeature([
          { name: User.name, schema: UserSchema },
          { name: Campaign.name, schema: CampaignSchema },
          { name: FictionalUser.name, schema: FictionalUserSchema },
        ]),
        AuthModule,
        UsersModule,
        CampaignsModule,
        TerminalsModule,
      ],
    }).compile();
    app = await createTestApp(module);
    userModel = module.get(getModelToken(User.name));

    const hash = await bcrypt.hash('pass', 12);
    await userModel.create({
      username: 'admin',
      passwordHash: hash,
      role: 'admin',
    });
    await userModel.create({
      username: 'player',
      passwordHash: hash,
      role: 'player',
    });

    const al = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { username: 'admin', password: 'pass' },
    });
    adminToken = JSON.parse(al.body).accessToken;
    const pl = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { username: 'player', password: 'pass' },
    });
    playerToken = JSON.parse(pl.body).accessToken;
    const me = await app.inject({
      method: 'GET',
      url: '/auth/me',
      headers: auth(playerToken),
    });
    playerId = JSON.parse(me.body).id;
  });

  afterAll(async () => {
    await app.close();
    await stopMongoMemoryServer();
  });

  it('self-heal: stale lastCampaignId is cleared on /auth/me and persisted', async () => {
    // Plant a stale lastCampaignId directly in the DB (simulates missed cascade)
    const fakeId = String(new Types.ObjectId());
    await userModel.updateOne(
      { _id: playerId },
      { $set: { lastCampaignId: fakeId } },
    );

    const res = await app.inject({
      method: 'GET',
      url: '/auth/me',
      headers: auth(playerToken),
    });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).lastCampaignId).toBeNull();

    // Verify it was persisted
    const userDoc = await userModel.findById(playerId).lean();
    expect(userDoc!.lastCampaignId).toBeNull();
  });

  it('/auth/me returns null lastCampaignId after campaign cascade delete', async () => {
    const cr = await app.inject({
      method: 'POST',
      url: '/campaigns',
      headers: auth(adminToken),
      payload: { name: 'Camp', isActive: true, isPublic: true },
    });
    const campId = JSON.parse(cr.body).id;

    // Set lastCampaignId via cascade-eligible operation
    await userModel.updateOne(
      { _id: playerId },
      { $set: { lastCampaignId: campId } },
    );

    // Admin deletes the campaign — cascade should clear it
    await app.inject({
      method: 'DELETE',
      url: `/campaigns/${campId}`,
      headers: auth(adminToken),
    });

    const res = await app.inject({
      method: 'GET',
      url: '/auth/me',
      headers: auth(playerToken),
    });
    expect(JSON.parse(res.body).lastCampaignId).toBeNull();
  });
});

describe('Terminal shareable flag and resolve (e2e)', () => {
  let app: NestFastifyApplication;
  let userModel: Model<User>;
  let terminalModelDb: ReturnType<Model<User>['db']['collection']>;
  let adminToken: string;
  let playerToken: string;
  let playerId: string;
  let campaignId: string;
  let publicTerminalId: string;
  let hiddenTerminalId: string;

  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const unlocksOf = async (id: string): Promise<string[]> => {
    const doc = await userModel.findById(id).lean();
    const raw = doc!.unlockedHiddenIds as unknown as
      | Map<string, string[]>
      | Record<string, string[]>
      | undefined;
    if (raw instanceof Map) return raw.get(campaignId) ?? [];
    return raw?.[campaignId] ?? [];
  };
  const resolve = (payload: object, token?: string) =>
    app.inject({
      method: 'POST',
      url: `/campaigns/${campaignId}/terminals/resolve`,
      headers: token ? auth(token) : {},
      payload,
    });

  beforeAll(async () => {
    const uri = await startMongoMemoryServer();
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [configuration] }),
        mongooseTestModule(uri),
        MongooseModule.forFeature([
          { name: User.name, schema: UserSchema },
          { name: FictionalUser.name, schema: FictionalUserSchema },
          { name: Campaign.name, schema: CampaignSchema },
        ]),
        AuthModule,
        UsersModule,
        CampaignsModule,
        TerminalsModule,
      ],
    }).compile();
    app = await createTestApp(module);
    userModel = module.get(getModelToken(User.name));
    terminalModelDb = userModel.db.collection('terminals');

    const hash = await bcrypt.hash('pass', 4);
    await userModel.create({
      username: 'admin',
      passwordHash: hash,
      role: 'admin',
    });
    await userModel.create({
      username: 'player',
      passwordHash: hash,
      role: 'player',
    });
    const login = async (username: string) =>
      JSON.parse(
        (
          await app.inject({
            method: 'POST',
            url: '/auth/login',
            payload: { username, password: 'pass' },
          })
        ).body,
      ).accessToken as string;
    adminToken = await login('admin');
    playerToken = await login('player');
    playerId = JSON.parse(
      (
        await app.inject({
          method: 'GET',
          url: '/auth/me',
          headers: auth(playerToken),
        })
      ).body,
    ).id;

    const cr = await app.inject({
      method: 'POST',
      url: '/campaigns',
      headers: auth(adminToken),
      payload: { name: 'C', isActive: true, isPublic: false },
    });
    campaignId = JSON.parse(cr.body).id;
    const ap = await app.inject({
      method: 'POST',
      url: `/campaigns/${campaignId}/players`,
      headers: auth(adminToken),
      payload: { playerId },
    });
    if (ap.statusCode >= 300) throw new Error(`add player failed: ${ap.body}`);

    const t1 = await app.inject({
      method: 'POST',
      url: `/campaigns/${campaignId}/terminals`,
      headers: auth(adminToken),
      payload: { meta: { title: 'Public T', public: true }, nodes: {} },
    });
    publicTerminalId = JSON.parse(t1.body).id;
    const t2 = await app.inject({
      method: 'POST',
      url: `/campaigns/${campaignId}/terminals`,
      headers: auth(adminToken),
      payload: {
        meta: {
          title: 'Registro del Sovrintendente',
          hiddenId: 'vault-101',
          public: false,
          shareable: false,
        },
        nodes: {},
      },
    });
    hiddenTerminalId = JSON.parse(t2.body).id;
  });

  afterAll(async () => {
    await app.close();
    await stopMongoMemoryServer();
  });

  describe('meta.shareable', () => {
    it('round-trips false through detail and export', async () => {
      const d = await app.inject({
        method: 'GET',
        url: `/terminals/${hiddenTerminalId}`,
        headers: auth(adminToken),
      });
      expect(JSON.parse(d.body).content.meta.shareable).toBe(false);
      const e = await app.inject({
        method: 'POST',
        url: `/terminals/${hiddenTerminalId}/export`,
        headers: auth(adminToken),
      });
      expect(JSON.parse(e.body).meta.shareable).toBe(false);
    });

    it('summary reports shareable (true when absent)', async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/campaigns/${campaignId}/terminals`,
        headers: auth(adminToken),
      });
      const list = JSON.parse(res.body) as { id: string; shareable: boolean }[];
      expect(list.find((t) => t.id === publicTerminalId)!.shareable).toBe(true);
      expect(list.find((t) => t.id === hiddenTerminalId)!.shareable).toBe(
        false,
      );
    });

    it('rejects a non-boolean shareable with 400', async () => {
      const res = await app.inject({
        method: 'POST',
        url: `/campaigns/${campaignId}/terminals`,
        headers: auth(adminToken),
        payload: { meta: { title: 'X', shareable: 'yes' }, nodes: {} },
      });
      expect(res.statusCode).toBe(400);
    });
  });

  describe('POST /campaigns/:id/terminals/resolve', () => {
    it('401 without a token', async () => {
      const res = await resolve({ hiddenId: 'vault-101' });
      expect(res.statusCode).toBe(401);
    });

    it.each([[{}], [{ hiddenId: 'a', terminalId: 'b' }], [{ hiddenId: 7 }]])(
      '400 for body %j',
      async (body) => {
        const res = await resolve(body, playerToken);
        expect(res.statusCode).toBe(400);
      },
    );

    it('private terminal by id before unlock → 404', async () => {
      const res = await resolve({ terminalId: hiddenTerminalId }, playerToken);
      expect(res.statusCode).toBe(404);
      expect(await unlocksOf(playerId)).toEqual([]);
    });

    it('player unlocks by name: added, no payload, no view, no lastCampaignId', async () => {
      const res = await resolve({ hiddenId: 'vault-101' }, playerToken);
      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body).toEqual({
        id: hiddenTerminalId,
        title: 'Registro del Sovrintendente',
        isPublic: false,
        hiddenId: 'vault-101',
        shareable: false,
        status: 'added',
      });
      expect(await unlocksOf(playerId)).toContain('vault-101');
      const t = await terminalModelDb.findOne({
        _id: new Types.ObjectId(hiddenTerminalId),
      });
      expect(t!.viewCount ?? 0).toBe(0);
      const u = await userModel.findById(playerId).lean();
      expect(u!.lastCampaignId ?? null).toBeNull();
    });

    it('then the terminal is listed with its hiddenId', async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/campaigns/${campaignId}/terminals`,
        headers: auth(playerToken),
      });
      const list = JSON.parse(res.body) as { id: string; hiddenId?: string }[];
      expect(list.find((t) => t.id === hiddenTerminalId)?.hiddenId).toBe(
        'vault-101',
      );
    });

    it('second resolve reports known; by id now visible', async () => {
      expect(
        JSON.parse((await resolve({ hiddenId: 'vault-101' }, playerToken)).body)
          .status,
      ).toBe('known');
      const byId = await resolve({ terminalId: hiddenTerminalId }, playerToken);
      expect(byId.statusCode).toBe(200);
      expect(JSON.parse(byId.body).status).toBe('known');
    });

    it('public terminal by id → known', async () => {
      const res = await resolve({ terminalId: publicTerminalId }, playerToken);
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body)).toMatchObject({
        status: 'known',
        isPublic: true,
      });
    });

    it('admin resolve reports known and records nothing', async () => {
      const res = await resolve({ hiddenId: 'vault-101' }, adminToken);
      expect(JSON.parse(res.body).status).toBe('known');
      const admin = await userModel.findOne({ username: 'admin' }).lean();
      const raw = admin!.unlockedHiddenIds as unknown as
        | Record<string, string[]>
        | Map<string, string[]>
        | undefined;
      const list = raw instanceof Map ? raw.get(campaignId) : raw?.[campaignId];
      expect(list ?? []).toEqual([]);
    });

    it('unknown name → 404 and stale unlock self-heals', async () => {
      await userModel.updateOne(
        { _id: playerId },
        { $addToSet: { [`unlockedHiddenIds.${campaignId}`]: 'gone-7' } },
      );
      const res = await resolve({ hiddenId: 'gone-7' }, playerToken);
      expect(res.statusCode).toBe(404);
      expect(await unlocksOf(playerId)).not.toContain('gone-7');
    });

    it('404 for a campaign the caller cannot access', async () => {
      const res = await app.inject({
        method: 'POST',
        url: `/campaigns/${String(new Types.ObjectId())}/terminals/resolve`,
        headers: auth(playerToken),
        payload: { hiddenId: 'vault-101' },
      });
      expect(res.statusCode).toBe(404);
    });
  });
});
