import { randomUUID } from 'node:crypto';
import { expect, test } from './fixtures';
import { login } from './helpers/auth';
import { ROLES, UNKNOWN_UUID } from './helpers/constants';
import { dateRange, TIMEZONE } from './helpers/dates';
import {
  assertStatus,
  createTeam,
  createUser,
  createWebsite,
  deleteTeam,
  deleteUser,
  deleteWebsite,
  uniqueDomain,
  uniqueName,
} from './helpers/entities';
import { HOSTNAME, PERSONAS } from './seed/dataset';

test.describe('Websites', () => {
  test.describe.configure({ mode: 'serial' });

  let teamId = '';
  let websiteId = '';
  let teamWebsiteId = '';
  let seedTeamWebsiteId = '';

  test.beforeAll(async ({ admin }) => {
    teamId = (await createTeam(admin)).id;
  });

  test.afterAll(async ({ admin }) => {
    for (const id of [websiteId, teamWebsiteId, seedTeamWebsiteId]) {
      if (id) {
        await deleteWebsite(admin, id);
      }
    }

    if (teamId) {
      await deleteTeam(admin, teamId);
    }
  });

  test('POST /api/websites creates a website for the current user', async ({ admin, seed }) => {
    const name = uniqueName('website');
    const domain = uniqueDomain();
    const response = await admin.post('/api/websites', { name, domain });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ name, domain, userId: seed.admin.id, shareId: null });

    websiteId = response.body.id;
  });

  test('POST /api/websites creates a website for a team', async ({ admin }) => {
    const response = await admin.post('/api/websites', {
      name: uniqueName('team-website'),
      domain: uniqueDomain(),
      teamId,
    });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ teamId, userId: null });

    teamWebsiteId = response.body.id;
  });

  test('POST /api/websites accepts a fixed id', async ({ admin }) => {
    const id = randomUUID();
    const response = await admin.post('/api/websites', {
      id,
      name: uniqueName('website'),
      domain: uniqueDomain(),
    });

    expect(response.status).toBe(200);
    expect(response.body.id).toBe(id);

    await deleteWebsite(admin, id);
  });

  test('POST /api/websites validates the body', async ({ admin }) => {
    const domain = await admin.post('/api/websites', { name: 'x', domain: 'not a domain' });
    const name = await admin.post('/api/websites', { domain: uniqueDomain() });

    expect(domain.status).toBe(400);
    expect(domain.body.error.code).toBe('bad-request');
    expect(name.status).toBe(400);
  });

  test('POST /api/websites requires a user that can create websites', async ({ api, viewer }) => {
    const anonymous = await api.post('/api/websites', { name: 'x', domain: uniqueDomain() });
    const viewOnly = await viewer.post('/api/websites', { name: 'x', domain: uniqueDomain() });

    expect(anonymous.status).toBe(401);
    expect(viewOnly.status).toBe(401);
  });

  test('GET /api/websites lists the current user websites', async ({ admin, user }) => {
    const response = await admin.get('/api/websites');
    const search = await admin.get('/api/websites', { params: { search: 'zzz-no-such-website' } });
    const other = await user.get('/api/websites');

    expect(response.status).toBe(200);
    expect(response.body.data.map((w: any) => w.id)).toContain(websiteId);
    expect(response.body.data.map((w: any) => w.id)).not.toContain(teamWebsiteId);
    expect(search.body.data).toHaveLength(0);
    expect(other.body.data.map((w: any) => w.id)).not.toContain(websiteId);
  });

  test('GET /api/websites?includeTeams includes team websites', async ({ admin }) => {
    const response = await admin.get('/api/websites', { params: { includeTeams: 'true' } });

    expect(response.status).toBe(200);
    expect(response.body.data.map((w: any) => w.id)).toContain(teamWebsiteId);
  });

  test('GET /api/websites/{websiteId} returns a website', async ({
    admin,
    api,
    viewer,
    share,
    seed,
  }) => {
    const response = await admin.get(`/api/websites/${websiteId}`);
    const shared = await (await share()).get(`/api/websites/${seed.website.id}`);
    const anonymous = await api.get(`/api/websites/${websiteId}`);
    const denied = await viewer.get(`/api/websites/${websiteId}`);

    expect(response.status).toBe(200);
    expect(response.body.id).toBe(websiteId);
    expect(shared.status).toBe(200);
    expect(shared.body.id).toBe(seed.website.id);
    expect(anonymous.status).toBe(401);
    expect(denied.status).toBe(401);
  });

  test('GET /api/websites/{websiteId} is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // Admins bypass the view check, so the owner and team member are a regular user.
    seedTeamWebsiteId = (await createWebsite(admin, { teamId: seed.team.id })).id;

    const owner = await user.get(`/api/websites/${seed.website2.id}`);
    const collaborator = await user.get(`/api/websites/${seedTeamWebsiteId}`);
    const hostilePersonal = await viewer.get(`/api/websites/${seed.website2.id}`);
    const hostileTeam = await viewer.get(`/api/websites/${seedTeamWebsiteId}`);

    expect(owner.status).toBe(200);
    expect(owner.body).toMatchObject({ id: seed.website2.id, userId: seed.user.id });
    expect(collaborator.status).toBe(200);
    expect(collaborator.body).toMatchObject({ id: seedTeamWebsiteId, teamId: seed.team.id });
    expect(hostilePersonal.status).toBe(401);
    expect(hostileTeam.status).toBe(401);
  });

  test('POST /api/websites/{websiteId} updates name and domain', async ({ admin, user }) => {
    const name = uniqueName('renamed');
    const domain = uniqueDomain();
    const response = await admin.post(`/api/websites/${websiteId}`, { name, domain });
    const denied = await user.post(`/api/websites/${websiteId}`, { name });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ id: websiteId, name, domain });
    expect(denied.status).toBe(401);
  });

  test('POST /api/websites/{websiteId} allows the owner and team members only', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    const owned = await createWebsite(user);
    const team = await createTeam(admin);
    const teamOwned = await createWebsite(admin, { teamId: team.id });

    try {
      const name = uniqueName('authz');
      const hostileOwned = await viewer.post(`/api/websites/${owned.id}`, { name });
      const hostileTeam = await viewer.post(`/api/websites/${teamOwned.id}`, { name });
      // `viewer` is view-only, so also check a regular user before they join the team.
      const nonMember = await user.post(`/api/websites/${teamOwned.id}`, { name });
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: seed.user.id,
        role: 'team-member',
      });
      const owner = await user.post(`/api/websites/${owned.id}`, { name });
      const collaborator = await user.post(`/api/websites/${teamOwned.id}`, { name });

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(nonMember.status).toBe(401);
      expect(joined.status).toBe(200);
      expect(owner.status).toBe(200);
      expect(owner.body).toMatchObject({ id: owned.id, name });
      expect(collaborator.status).toBe(200);
      expect(collaborator.body).toMatchObject({ id: teamOwned.id, name });
    } finally {
      await deleteWebsite(admin, owned.id);
      await deleteWebsite(admin, teamOwned.id);
      await deleteTeam(admin, team.id);
    }
  });

  test('POST /api/websites/{websiteId} manages the legacy share id', async ({ admin }) => {
    const created = await admin.post(`/api/websites/${websiteId}`, { shareId: 'SPECSHARE1' });
    const removed = await admin.post(`/api/websites/${websiteId}`, { shareId: null });

    expect(created.status).toBe(200);
    expect(created.body.shareId).toBe('SPECSHARE1');
    expect(removed.status).toBe(200);
    expect(removed.body.shareId).toBeNull();
  });

  test('POST /api/websites/{websiteId} updates the recorder config', async ({ admin, api }) => {
    const enabled = await admin.post(`/api/websites/${websiteId}`, {
      replayConfig: { replayEnabled: true, sampleRate: 0.5, maskLevel: 'strict' },
    });
    const recorder = await api.get(`/api/websites/${websiteId}/recorder`);
    const disabled = await admin.post(`/api/websites/${websiteId}`, { replayConfig: null });
    const recorderOff = await api.get(`/api/websites/${websiteId}/recorder`);

    expect(enabled.status).toBe(200);
    expect(recorder.status).toBe(200);
    expect(recorder.body).toMatchObject({
      enabled: true,
      replayEnabled: true,
      heatmapEnabled: false,
      sampleRate: 0.5,
      maskLevel: 'strict',
    });
    expect(disabled.status).toBe(200);
    expect(recorderOff.body).toEqual({ enabled: false });
  });

  test('GET /api/websites/{websiteId}/recorder is public and CORS enabled', async ({ api }) => {
    const response = await api.get(`/api/websites/${UNKNOWN_UUID}/recorder`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ enabled: false });
    expect(response.headers['access-control-allow-origin']).toBe('*');
  });

  test('GET /api/websites/charts returns chart data for accessible websites', async ({
    admin,
    viewer,
    seed,
  }) => {
    const response = await admin.get('/api/websites/charts', {
      params: { ids: `${seed.website.id},${seed.website2.id}` },
    });
    const denied = await viewer.get('/api/websites/charts', { params: { ids: seed.website.id } });
    const invalid = await admin.get('/api/websites/charts', { params: { ids: 'nope' } });

    expect(response.status).toBe(200);
    // `data` is keyed by website id; ids the caller cannot view are silently dropped.
    expect(Object.keys(response.body.data).sort()).toEqual(
      [seed.website.id, seed.website2.id].sort(),
    );
    expect(denied.status).toBe(200);
    expect(denied.body.data).toEqual({});
    expect(invalid.status).toBe(400);
  });

  test('GET /api/websites/{websiteId}/daterange returns the data window', async ({
    admin,
    share,
    viewer,
    seed,
  }) => {
    const response = await admin.get(`/api/websites/${seed.website.id}/daterange`);
    const shared = await (await share()).get(`/api/websites/${seed.website.id}/daterange`);
    const denied = await viewer.get(`/api/websites/${seed.website.id}/daterange`);

    expect(response.status).toBe(200);
    expect(new Date(response.body.startDate).getTime()).toBeGreaterThanOrEqual(seed.range.startAt);
    expect(new Date(response.body.endDate).getTime()).toBeGreaterThanOrEqual(
      new Date(response.body.startDate).getTime(),
    );
    expect(shared.status).toBe(200);
    expect(denied.status).toBe(401);
  });

  test('GET /api/websites/{websiteId}/goals is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` owns website2 and is a team member; admin would bypass both permission checks.
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const owner = await user.get(`/api/websites/${seed.website2.id}/goals`);
      const collaborator = await user.get(`/api/websites/${teamWebsite.id}/goals`);
      const hostileOwned = await viewer.get(`/api/websites/${seed.website2.id}/goals`);
      const hostileTeam = await viewer.get(`/api/websites/${teamWebsite.id}/goals`);

      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
    } finally {
      await deleteWebsite(admin, teamWebsite.id);
    }
  });

  test('GET /api/websites/{websiteId}/goals denies a user removed from the team and keeps the website', async ({
    admin,
    api,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;

      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can list the team website's goals.
      const allowed = await member.get(`/api/websites/${sharedId}/goals`);
      expect(allowed.status).toBe(200);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(`/api/websites/${sharedId}`);

      const denied = await member.get(`/api/websites/${sharedId}/goals`);
      const deniedWrite = await member.post(`/api/websites/${sharedId}`, {
        name: uniqueName('ex-member'),
      });

      const after = await admin.get(`/api/websites/${sharedId}`);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(deniedWrite.status).toBe(401);
      // The website is unchanged.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('GET /api/websites/{websiteId}/goals/stats is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` owns website2 and is a team member; admin would bypass both permission checks.
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const statsPath = (websiteId: string) => `/api/websites/${websiteId}/goals/stats`;
      // The query is validated before the permission check.
      const query = { params: dateRange(seed, { type: 'path', value: '/' }) };

      const hostileOwned = await viewer.get(statsPath(seed.website2.id), query);
      const hostileTeam = await viewer.get(statsPath(teamWebsite.id), query);
      const owner = await user.get(statsPath(seed.website2.id), query);
      const collaborator = await user.get(statsPath(teamWebsite.id), query);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
    } finally {
      await deleteWebsite(admin, teamWebsite.id);
    }
  });

  test('GET /api/websites/{websiteId}/goals/stats denies a user removed from the team and keeps the website', async ({
    admin,
    api,
    seed,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;
      const path = `/api/websites/${sharedId}/goals/stats`;
      // The query is validated before the permission check.
      const query = { params: dateRange(seed, { type: 'path', value: '/' }) };

      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can read the goal stats of the team website.
      const allowed = await member.get(path, query);
      expect(allowed.status).toBe(200);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(`/api/websites/${sharedId}`);

      const denied = await member.get(path, query);
      // A write with the stale login is denied too, so the website can only be unchanged by denial.
      const deniedWrite = await member.post(`/api/websites/${sharedId}`, {
        name: uniqueName('ex-member'),
      });

      const after = await admin.get(`/api/websites/${sharedId}`);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(deniedWrite.status).toBe(401);
      // The website is unchanged after the denied write.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('GET /api/websites/{websiteId}/heatmaps is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` owns website2 and is a team member; admin would bypass both permission checks.
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const heatmapsPath = (websiteId: string) => `/api/websites/${websiteId}/heatmaps`;
      // The query is validated before the permission check.
      const query = { params: dateRange(seed, { mode: 'click', urlPath: '/' }) };

      const hostileOwned = await viewer.get(heatmapsPath(seed.website2.id), query);
      const hostileTeam = await viewer.get(heatmapsPath(teamWebsite.id), query);
      const owner = await user.get(heatmapsPath(seed.website2.id), query);
      const collaborator = await user.get(heatmapsPath(teamWebsite.id), query);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
    } finally {
      await deleteWebsite(admin, teamWebsite.id);
    }
  });

  test('GET /api/websites/{websiteId}/heatmaps denies a user removed from the team and keeps the website', async ({
    admin,
    api,
    seed,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;
      const path = `/api/websites/${sharedId}/heatmaps`;
      // The query is validated before the permission check.
      const query = { params: dateRange(seed, { mode: 'click', urlPath: '/' }) };

      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can read the heatmaps of the team website.
      const allowed = await member.get(path, query);
      expect(allowed.status).toBe(200);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(`/api/websites/${sharedId}`);

      const denied = await member.get(path, query);
      // A write with the stale login is denied too, so the website can only be unchanged by denial.
      const deniedWrite = await member.post(`/api/websites/${sharedId}`, {
        name: uniqueName('ex-member'),
      });

      const after = await admin.get(`/api/websites/${sharedId}`);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(deniedWrite.status).toBe(401);
      // The website is unchanged after the denied write.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('GET /api/websites/{websiteId}/journeys is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` owns website2 and is a team member; admin would bypass both permission checks.
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const journeysPath = (websiteId: string) => `/api/websites/${websiteId}/journeys`;
      // The query is validated before the permission check.
      const query = { params: dateRange(seed, { steps: 3 }) };

      const hostileOwned = await viewer.get(journeysPath(seed.website2.id), query);
      const hostileTeam = await viewer.get(journeysPath(teamWebsite.id), query);
      const owner = await user.get(journeysPath(seed.website2.id), query);
      const collaborator = await user.get(journeysPath(teamWebsite.id), query);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
    } finally {
      await deleteWebsite(admin, teamWebsite.id);
    }
  });

  test('GET /api/websites/{websiteId}/journeys denies a user removed from the team and keeps the website', async ({
    admin,
    api,
    seed,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;
      const path = `/api/websites/${sharedId}/journeys`;
      // The query is validated before the permission check.
      const query = { params: dateRange(seed, { steps: 3 }) };

      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can read the journeys of the team website.
      const allowed = await member.get(path, query);
      expect(allowed.status).toBe(200);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(`/api/websites/${sharedId}`);

      const denied = await member.get(path, query);
      // A write with the stale login is denied too, so the website can only be unchanged by denial.
      const deniedWrite = await member.post(`/api/websites/${sharedId}`, {
        name: uniqueName('ex-member'),
      });

      const after = await admin.get(`/api/websites/${sharedId}`);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(deniedWrite.status).toBe(401);
      // The website is unchanged after the denied write.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('GET /api/websites/{websiteId}/utm/metrics is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` owns website2 and is a team member; admin would bypass both permission checks.
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const utmMetricsPath = (websiteId: string) => `/api/websites/${websiteId}/utm/metrics`;
      // The query is validated before the permission check.
      const query = { params: dateRange(seed, { type: 'utm_source' }) };

      const hostileOwned = await viewer.get(utmMetricsPath(seed.website2.id), query);
      const hostileTeam = await viewer.get(utmMetricsPath(teamWebsite.id), query);
      const owner = await user.get(utmMetricsPath(seed.website2.id), query);
      const collaborator = await user.get(utmMetricsPath(teamWebsite.id), query);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
    } finally {
      await deleteWebsite(admin, teamWebsite.id);
    }
  });

  test('GET /api/websites/{websiteId}/values is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` owns website2 and is a team member; admin would bypass both permission checks.
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const valuesPath = (websiteId: string) => `/api/websites/${websiteId}/values`;
      // The query is validated before the permission check.
      const query = { params: dateRange(seed, { type: 'path' }) };

      const hostileOwned = await viewer.get(valuesPath(seed.website2.id), query);
      const hostileTeam = await viewer.get(valuesPath(teamWebsite.id), query);
      const owner = await user.get(valuesPath(seed.website2.id), query);
      const collaborator = await user.get(valuesPath(teamWebsite.id), query);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
    } finally {
      await deleteWebsite(admin, teamWebsite.id);
    }
  });

  test('GET /api/websites/{websiteId}/metrics is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` owns website2 and is a team member; admin would bypass both permission checks.
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const metricsPath = (websiteId: string) => `/api/websites/${websiteId}/metrics`;
      // The query is validated before the permission check.
      const query = { params: dateRange(seed, { type: 'os' }) };

      const hostileOwned = await viewer.get(metricsPath(seed.website2.id), query);
      const hostileTeam = await viewer.get(metricsPath(teamWebsite.id), query);
      const owner = await user.get(metricsPath(seed.website2.id), query);
      const collaborator = await user.get(metricsPath(teamWebsite.id), query);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
    } finally {
      await deleteWebsite(admin, teamWebsite.id);
    }
  });

  test('GET /api/websites/{websiteId}/metrics denies a user removed from the team and keeps the website', async ({
    admin,
    api,
    seed,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;
      const path = `/api/websites/${sharedId}/metrics`;
      // The query is validated before the permission check.
      const query = { params: dateRange(seed, { type: 'os' }) };

      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can read the metrics of the team website.
      const allowed = await member.get(path, query);
      expect(allowed.status).toBe(200);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(`/api/websites/${sharedId}`);

      const denied = await member.get(path, query);
      // A write with the stale login is denied too, so the website can only be unchanged by denial.
      const deniedWrite = await member.post(`/api/websites/${sharedId}`, {
        name: uniqueName('ex-member'),
      });

      const after = await admin.get(`/api/websites/${sharedId}`);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(deniedWrite.status).toBe(401);
      // The website is unchanged after the denied write.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('GET /api/websites/{websiteId}/performance/chart is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` owns website2 and is a team member; admin would bypass both permission checks.
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const chartPath = (websiteId: string) => `/api/websites/${websiteId}/performance/chart`;
      // The query is validated before the permission check.
      const query = { params: dateRange(seed, { unit: 'day' }) };

      const hostileOwned = await viewer.get(chartPath(seed.website2.id), query);
      const hostileTeam = await viewer.get(chartPath(teamWebsite.id), query);
      const owner = await user.get(chartPath(seed.website2.id), query);
      const collaborator = await user.get(chartPath(teamWebsite.id), query);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
    } finally {
      await deleteWebsite(admin, teamWebsite.id);
    }
  });

  test('GET /api/websites/{websiteId}/performance/chart denies a user removed from the team and keeps the website', async ({
    admin,
    api,
    seed,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;
      const path = `/api/websites/${sharedId}/performance/chart`;
      // The query is validated before the permission check.
      const query = { params: dateRange(seed, { unit: 'day' }) };

      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can read the performance chart of the team website.
      const allowed = await member.get(path, query);
      expect(allowed.status).toBe(200);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(`/api/websites/${sharedId}`);

      const denied = await member.get(path, query);
      // A write with the stale login is denied too, so the website can only be unchanged by denial.
      const deniedWrite = await member.post(`/api/websites/${sharedId}`, {
        name: uniqueName('ex-member'),
      });

      const after = await admin.get(`/api/websites/${sharedId}`);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(deniedWrite.status).toBe(401);
      // The website is unchanged after the denied write.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('GET /api/websites/{websiteId}/performance/metrics is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` owns website2 and is a team member; admin would bypass both permission checks.
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const metricsPath = (websiteId: string) => `/api/websites/${websiteId}/performance/metrics`;
      // The query is validated before the permission check.
      const query = { params: dateRange(seed, { type: 'path' }) };

      const hostileOwned = await viewer.get(metricsPath(seed.website2.id), query);
      const hostileTeam = await viewer.get(metricsPath(teamWebsite.id), query);
      const owner = await user.get(metricsPath(seed.website2.id), query);
      const collaborator = await user.get(metricsPath(teamWebsite.id), query);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
    } finally {
      await deleteWebsite(admin, teamWebsite.id);
    }
  });

  test('GET /api/websites/{websiteId}/performance/metrics denies a user removed from the team and keeps the website', async ({
    admin,
    api,
    seed,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;
      const path = `/api/websites/${sharedId}/performance/metrics`;
      // The query is validated before the permission check.
      const query = { params: dateRange(seed, { type: 'path' }) };

      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can read the performance metrics of the team website.
      const allowed = await member.get(path, query);
      expect(allowed.status).toBe(200);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(`/api/websites/${sharedId}`);

      const denied = await member.get(path, query);
      // A write with the stale login is denied too, so the website can only be unchanged by denial.
      const deniedWrite = await member.post(`/api/websites/${sharedId}`, {
        name: uniqueName('ex-member'),
      });

      const after = await admin.get(`/api/websites/${sharedId}`);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(deniedWrite.status).toBe(401);
      // The website is unchanged after the denied write.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('GET /api/websites/{websiteId}/performance/stats is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` owns website2 and is a team member; admin would bypass both permission checks.
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const statsPath = (websiteId: string) => `/api/websites/${websiteId}/performance/stats`;
      // The query is validated before the permission check.
      const query = { params: dateRange(seed) };

      const hostileOwned = await viewer.get(statsPath(seed.website2.id), query);
      const hostileTeam = await viewer.get(statsPath(teamWebsite.id), query);
      const owner = await user.get(statsPath(seed.website2.id), query);
      const collaborator = await user.get(statsPath(teamWebsite.id), query);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
    } finally {
      await deleteWebsite(admin, teamWebsite.id);
    }
  });

  test('GET /api/websites/{websiteId}/performance/stats denies a user removed from the team and keeps the website', async ({
    admin,
    api,
    seed,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;
      const path = `/api/websites/${sharedId}/performance/stats`;
      // The query is validated before the permission check.
      const query = { params: dateRange(seed) };

      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can read the performance stats of the team website.
      const allowed = await member.get(path, query);
      expect(allowed.status).toBe(200);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(`/api/websites/${sharedId}`);

      const denied = await member.get(path, query);
      // A write with the stale login is denied too, so the website can only be unchanged by denial.
      const deniedWrite = await member.post(`/api/websites/${sharedId}`, {
        name: uniqueName('ex-member'),
      });

      const after = await admin.get(`/api/websites/${sharedId}`);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(deniedWrite.status).toBe(401);
      // The website is unchanged after the denied write.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('GET /api/websites/{websiteId}/recorder is public for every signed-in identity', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // The route skips auth by contract, so owners, team members and unrelated users all get 2xx.
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const recorderPath = (websiteId: string) => `/api/websites/${websiteId}/recorder`;

      const hostileOwned = await viewer.get(recorderPath(seed.website2.id));
      const hostileTeam = await viewer.get(recorderPath(teamWebsite.id));
      const owner = await user.get(recorderPath(seed.website2.id));
      const collaborator = await user.get(recorderPath(teamWebsite.id));

      for (const response of [hostileOwned, hostileTeam, owner, collaborator]) {
        expect(response.status).toBeGreaterThanOrEqual(200);
        expect(response.status).toBeLessThan(300);
      }
    } finally {
      await deleteWebsite(admin, teamWebsite.id);
    }
  });

  test('GET /api/websites/{websiteId}/replays is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` owns website2 and is a team member; admin would bypass both permission checks.
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const replaysPath = (websiteId: string) => `/api/websites/${websiteId}/replays`;
      // The query is validated before the permission check.
      const query = { params: dateRange(seed) };

      const hostileOwned = await viewer.get(replaysPath(seed.website2.id), query);
      const hostileTeam = await viewer.get(replaysPath(teamWebsite.id), query);
      const owner = await user.get(replaysPath(seed.website2.id), query);
      const collaborator = await user.get(replaysPath(teamWebsite.id), query);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
    } finally {
      await deleteWebsite(admin, teamWebsite.id);
    }
  });

  test('GET /api/websites/{websiteId}/replays/saved is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` owns website2 and is a team member; admin would bypass both permission checks.
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const savedPath = (websiteId: string) => `/api/websites/${websiteId}/replays/saved`;

      const hostileOwned = await viewer.get(savedPath(seed.website2.id));
      const hostileTeam = await viewer.get(savedPath(teamWebsite.id));
      const owner = await user.get(savedPath(seed.website2.id));
      const collaborator = await user.get(savedPath(teamWebsite.id));

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
    } finally {
      await deleteWebsite(admin, teamWebsite.id);
    }
  });

  test('GET /api/websites/{websiteId}/replays/saved denies a user removed from the team and keeps the website', async ({
    admin,
    api,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;
      const path = `/api/websites/${sharedId}/replays/saved`;

      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can list the saved replays of the team website.
      const allowed = await member.get(path);
      expect(allowed.status).toBe(200);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(`/api/websites/${sharedId}`);

      const denied = await member.get(path);
      // A write with the stale login is denied too, so the website can only be unchanged by denial.
      const deniedWrite = await member.post(`/api/websites/${sharedId}`, {
        name: uniqueName('ex-member'),
      });

      const after = await admin.get(`/api/websites/${sharedId}`);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(deniedWrite.status).toBe(401);
      // The website is unchanged after the denied write.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('GET /api/websites/{websiteId}/retention is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` owns website2 and is a team member; admin would bypass both permission checks.
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const retentionPath = (websiteId: string) => `/api/websites/${websiteId}/retention`;
      // The query is validated before the permission check.
      const query = { params: dateRange(seed) };

      const hostileOwned = await viewer.get(retentionPath(seed.website2.id), query);
      const hostileTeam = await viewer.get(retentionPath(teamWebsite.id), query);
      const owner = await user.get(retentionPath(seed.website2.id), query);
      const collaborator = await user.get(retentionPath(teamWebsite.id), query);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
    } finally {
      await deleteWebsite(admin, teamWebsite.id);
    }
  });

  test('GET /api/websites/{websiteId}/retention denies a user removed from the team and keeps the website', async ({
    admin,
    api,
    seed,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;
      const path = `/api/websites/${sharedId}/retention`;
      // The query is validated before the permission check.
      const query = { params: dateRange(seed) };

      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can read the retention of the team website.
      const allowed = await member.get(path, query);
      expect(allowed.status).toBe(200);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(`/api/websites/${sharedId}`);

      const denied = await member.get(path, query);
      // A write with the stale login is denied too, so the website can only be unchanged by denial.
      const deniedWrite = await member.post(`/api/websites/${sharedId}`, {
        name: uniqueName('ex-member'),
      });

      const after = await admin.get(`/api/websites/${sharedId}`);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(deniedWrite.status).toBe(401);
      // The website is unchanged after the denied write.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('GET /api/websites/{websiteId}/revenue/chart is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` owns website2 and is a team member; admin would bypass both permission checks.
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const chartPath = (websiteId: string) => `/api/websites/${websiteId}/revenue/chart`;
      // The query is validated before the permission check.
      const query = {
        params: dateRange(seed, { currency: seed.data.currency, unit: 'day', timezone: TIMEZONE }),
      };

      const hostileOwned = await viewer.get(chartPath(seed.website2.id), query);
      const hostileTeam = await viewer.get(chartPath(teamWebsite.id), query);
      const owner = await user.get(chartPath(seed.website2.id), query);
      const collaborator = await user.get(chartPath(teamWebsite.id), query);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
    } finally {
      await deleteWebsite(admin, teamWebsite.id);
    }
  });

  test('GET /api/websites/{websiteId}/revenue/chart denies a user removed from the team and keeps the website', async ({
    admin,
    api,
    seed,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;
      const path = `/api/websites/${sharedId}/revenue/chart`;
      // The query is validated before the permission check.
      const query = {
        params: dateRange(seed, { currency: seed.data.currency, unit: 'day', timezone: TIMEZONE }),
      };

      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can read the revenue chart of the team website.
      const allowed = await member.get(path, query);
      expect(allowed.status).toBe(200);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(`/api/websites/${sharedId}`);

      const denied = await member.get(path, query);
      // A write with the stale login is denied too, so the website can only be unchanged by denial.
      const deniedWrite = await member.post(`/api/websites/${sharedId}`, {
        name: uniqueName('ex-member'),
      });

      const after = await admin.get(`/api/websites/${sharedId}`);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(deniedWrite.status).toBe(401);
      // The website is unchanged after the denied write.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('GET /api/websites/{websiteId}/revenue/metrics is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` owns website2 and is a team member; admin would bypass both permission checks.
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const metricsPath = (websiteId: string) => `/api/websites/${websiteId}/revenue/metrics`;
      // The query is validated before the permission check.
      const query = {
        params: dateRange(seed, { currency: seed.data.currency, type: 'country' }),
      };

      const hostileOwned = await viewer.get(metricsPath(seed.website2.id), query);
      const hostileTeam = await viewer.get(metricsPath(teamWebsite.id), query);
      const owner = await user.get(metricsPath(seed.website2.id), query);
      const collaborator = await user.get(metricsPath(teamWebsite.id), query);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
    } finally {
      await deleteWebsite(admin, teamWebsite.id);
    }
  });

  test('GET /api/websites/{websiteId}/revenue/metrics denies a user removed from the team and keeps the website', async ({
    admin,
    api,
    seed,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;
      const path = `/api/websites/${sharedId}/revenue/metrics`;
      // The query is validated before the permission check.
      const query = {
        params: dateRange(seed, { currency: seed.data.currency, type: 'country' }),
      };

      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can read the revenue metrics of the team website.
      const allowed = await member.get(path, query);
      expect(allowed.status).toBe(200);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(`/api/websites/${sharedId}`);

      const denied = await member.get(path, query);
      // A write with the stale login is denied too, so the website can only be unchanged by denial.
      const deniedWrite = await member.post(`/api/websites/${sharedId}`, {
        name: uniqueName('ex-member'),
      });

      const after = await admin.get(`/api/websites/${sharedId}`);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(deniedWrite.status).toBe(401);

      // The website is unchanged after the denied write.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('GET /api/websites/{websiteId}/revenue/sessions is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` owns website2 and is a team member; admin would bypass both permission checks.
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const sessionsPath = (websiteId: string) => `/api/websites/${websiteId}/revenue/sessions`;
      // The query is validated before the permission check.
      const query = {
        params: dateRange(seed, { currency: seed.data.currency }),
      };

      const hostileOwned = await viewer.get(sessionsPath(seed.website2.id), query);
      const hostileTeam = await viewer.get(sessionsPath(teamWebsite.id), query);
      const owner = await user.get(sessionsPath(seed.website2.id), query);
      const collaborator = await user.get(sessionsPath(teamWebsite.id), query);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
    } finally {
      await deleteWebsite(admin, teamWebsite.id);
    }
  });

  test('GET /api/websites/{websiteId}/revenue/sessions denies a user removed from the team and keeps the website', async ({
    admin,
    api,
    seed,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;
      const path = `/api/websites/${sharedId}/revenue/sessions`;
      // The query is validated before the permission check.
      const query = {
        params: dateRange(seed, { currency: seed.data.currency }),
      };

      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can read the revenue sessions of the team website.
      const allowed = await member.get(path, query);
      expect(allowed.status).toBe(200);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(`/api/websites/${sharedId}`);

      const denied = await member.get(path, query);
      // A write with the stale login is denied too, so the website can only be unchanged by denial.
      const deniedWrite = await member.post(`/api/websites/${sharedId}`, {
        name: uniqueName('ex-member'),
      });

      const after = await admin.get(`/api/websites/${sharedId}`);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(deniedWrite.status).toBe(401);

      // The website is unchanged after the denied write.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('GET /api/websites/{websiteId}/revenue/stats is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` owns website2 and is a team member; admin would bypass both permission checks.
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const statsPath = (websiteId: string) => `/api/websites/${websiteId}/revenue/stats`;
      // The query is validated before the permission check.
      const query = {
        params: dateRange(seed, { currency: seed.data.currency }),
      };

      const hostileOwned = await viewer.get(statsPath(seed.website2.id), query);
      const hostileTeam = await viewer.get(statsPath(teamWebsite.id), query);
      const owner = await user.get(statsPath(seed.website2.id), query);
      const collaborator = await user.get(statsPath(teamWebsite.id), query);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
    } finally {
      await deleteWebsite(admin, teamWebsite.id);
    }
  });

  test('GET /api/websites/{websiteId}/revenue/stats denies a user removed from the team and keeps the website', async ({
    admin,
    api,
    seed,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;
      const path = `/api/websites/${sharedId}/revenue/stats`;
      // The query is validated before the permission check.
      const query = {
        params: dateRange(seed, { currency: seed.data.currency }),
      };

      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can read the revenue stats of the team website.
      const allowed = await member.get(path, query);
      expect(allowed.status).toBe(200);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(`/api/websites/${sharedId}`);

      const denied = await member.get(path, query);
      // A write with the stale login is denied too, so the website can only be unchanged by denial.
      const deniedWrite = await member.post(`/api/websites/${sharedId}`, {
        name: uniqueName('ex-member'),
      });

      const after = await admin.get(`/api/websites/${sharedId}`);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(deniedWrite.status).toBe(401);

      // The website is unchanged after the denied write.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('GET /api/websites/{websiteId}/session-data-pivot is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` owns website2 and is a team member; admin would bypass both permission checks.
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const pivotPath = (websiteId: string) => `/api/websites/${websiteId}/session-data-pivot`;
      // The query is validated before the permission check.
      const query = {
        params: dateRange(seed, { propertyName: 'plan' }),
      };

      const hostileOwned = await viewer.get(pivotPath(seed.website2.id), query);
      const hostileTeam = await viewer.get(pivotPath(teamWebsite.id), query);
      const owner = await user.get(pivotPath(seed.website2.id), query);
      const collaborator = await user.get(pivotPath(teamWebsite.id), query);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
    } finally {
      await deleteWebsite(admin, teamWebsite.id);
    }
  });

  test('GET /api/websites/{websiteId}/session-data/array-series is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` owns website2 and is a team member; admin would bypass both permission checks.
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const seriesPath = (websiteId: string) =>
        `/api/websites/${websiteId}/session-data/array-series`;
      // The query is validated before the permission check.
      const query = {
        params: dateRange(seed, { propertyName: 'plan' }),
      };

      const hostileOwned = await viewer.get(seriesPath(seed.website2.id), query);
      const hostileTeam = await viewer.get(seriesPath(teamWebsite.id), query);
      const owner = await user.get(seriesPath(seed.website2.id), query);
      const collaborator = await user.get(seriesPath(teamWebsite.id), query);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
    } finally {
      await deleteWebsite(admin, teamWebsite.id);
    }
  });

  test('GET /api/websites/{websiteId}/session-data/array-series denies a user removed from the team and keeps the website', async ({
    admin,
    api,
    seed,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;
      const path = `/api/websites/${sharedId}/session-data/array-series`;
      // The query is validated before the permission check.
      const query = {
        params: dateRange(seed, { propertyName: 'tags' }),
      };

      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can read the session data array series of the team website.
      const allowed = await member.get(path, query);
      expect(allowed.status).toBe(200);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(`/api/websites/${sharedId}`);

      const denied = await member.get(path, query);
      // A write with the stale login is denied too, so the website can only be unchanged by denial.
      const deniedWrite = await member.post(`/api/websites/${sharedId}`, {
        name: uniqueName('ex-member'),
      });

      const after = await admin.get(`/api/websites/${sharedId}`);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(deniedWrite.status).toBe(401);

      // The website is unchanged after the denied write.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('GET /api/websites/{websiteId}/session-data/date-series is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` owns website2 and is a team member; admin would bypass both permission checks.
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const seriesPath = (websiteId: string) =>
        `/api/websites/${websiteId}/session-data/date-series`;
      // The query is validated before the permission check.
      const query = {
        params: dateRange(seed, { propertyName: 'signedUpAt' }),
      };

      const hostileOwned = await viewer.get(seriesPath(seed.website2.id), query);
      const hostileTeam = await viewer.get(seriesPath(teamWebsite.id), query);
      const owner = await user.get(seriesPath(seed.website2.id), query);
      const collaborator = await user.get(seriesPath(teamWebsite.id), query);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
    } finally {
      await deleteWebsite(admin, teamWebsite.id);
    }
  });

  test('GET /api/websites/{websiteId}/session-data/date-series denies a user removed from the team and keeps the website', async ({
    admin,
    api,
    seed,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;
      const path = `/api/websites/${sharedId}/session-data/date-series`;
      // The query is validated before the permission check.
      const query = {
        params: dateRange(seed, { propertyName: 'signedUpAt' }),
      };

      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can read the session data date series of the team website.
      const allowed = await member.get(path, query);
      expect(allowed.status).toBe(200);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(`/api/websites/${sharedId}`);

      const denied = await member.get(path, query);
      // A write with the stale login is denied too, so the website can only be unchanged by denial.
      const deniedWrite = await member.post(`/api/websites/${sharedId}`, {
        name: uniqueName('ex-member'),
      });

      const after = await admin.get(`/api/websites/${sharedId}`);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(deniedWrite.status).toBe(401);

      // The website is unchanged after the denied write.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('GET /api/websites/{websiteId}/session-data/numeric-series is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` owns website2 and is a team member; admin would bypass both permission checks.
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const seriesPath = (websiteId: string) =>
        `/api/websites/${websiteId}/session-data/numeric-series`;
      // The query is validated before the permission check.
      const query = {
        params: dateRange(seed, { propertyName: 'seats' }),
      };

      const hostileOwned = await viewer.get(seriesPath(seed.website2.id), query);
      const hostileTeam = await viewer.get(seriesPath(teamWebsite.id), query);
      const owner = await user.get(seriesPath(seed.website2.id), query);
      const collaborator = await user.get(seriesPath(teamWebsite.id), query);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
    } finally {
      await deleteWebsite(admin, teamWebsite.id);
    }
  });

  test('GET /api/websites/{websiteId}/session-data/numeric-series denies a user removed from the team and keeps the website', async ({
    admin,
    api,
    seed,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;
      const path = `/api/websites/${sharedId}/session-data/numeric-series`;
      // The query is validated before the permission check.
      const query = {
        params: dateRange(seed, { propertyName: 'seats' }),
      };

      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can read the session data numeric series of the team website.
      const allowed = await member.get(path, query);
      expect(allowed.status).toBe(200);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(`/api/websites/${sharedId}`);

      const denied = await member.get(path, query);
      // A write with the stale login is denied too, so the website can only be unchanged by denial.
      const deniedWrite = await member.post(`/api/websites/${sharedId}`, {
        name: uniqueName('ex-member'),
      });

      const after = await admin.get(`/api/websites/${sharedId}`);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(deniedWrite.status).toBe(401);

      // The website is unchanged after the denied write.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('GET /api/websites/{websiteId}/session-data/numeric-stats is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` owns website2 and is a team member; admin would bypass both permission checks.
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const statsPath = (websiteId: string) =>
        `/api/websites/${websiteId}/session-data/numeric-stats`;
      // The query is validated before the permission check.
      const query = {
        params: dateRange(seed, { propertyName: 'seats' }),
      };

      const hostileOwned = await viewer.get(statsPath(seed.website2.id), query);
      const hostileTeam = await viewer.get(statsPath(teamWebsite.id), query);
      const owner = await user.get(statsPath(seed.website2.id), query);
      const collaborator = await user.get(statsPath(teamWebsite.id), query);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
    } finally {
      await deleteWebsite(admin, teamWebsite.id);
    }
  });

  test('GET /api/websites/{websiteId}/session-data/numeric-stats denies a user removed from the team and keeps the website', async ({
    admin,
    api,
    seed,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;
      const path = `/api/websites/${sharedId}/session-data/numeric-stats`;
      // The query is validated before the permission check.
      const query = {
        params: dateRange(seed, { propertyName: 'seats' }),
      };

      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can read the session data numeric stats of the team website.
      const allowed = await member.get(path, query);
      expect(allowed.status).toBe(200);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(`/api/websites/${sharedId}`);

      const denied = await member.get(path, query);
      // A write with the stale login is denied too, so the website can only be unchanged by denial.
      const deniedWrite = await member.post(`/api/websites/${sharedId}`, {
        name: uniqueName('ex-member'),
      });

      const after = await admin.get(`/api/websites/${sharedId}`);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(deniedWrite.status).toBe(401);

      // The website is unchanged after the denied write.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('GET /api/websites/{websiteId}/session-data/properties is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` owns website2 and is a team member; admin would bypass both permission checks.
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const propertiesPath = (websiteId: string) =>
        `/api/websites/${websiteId}/session-data/properties`;
      // The query is validated before the permission check.
      const query = {
        params: dateRange(seed),
      };

      const hostileOwned = await viewer.get(propertiesPath(seed.website2.id), query);
      const hostileTeam = await viewer.get(propertiesPath(teamWebsite.id), query);
      const owner = await user.get(propertiesPath(seed.website2.id), query);
      const collaborator = await user.get(propertiesPath(teamWebsite.id), query);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
    } finally {
      await deleteWebsite(admin, teamWebsite.id);
    }
  });

  test('GET /api/websites/{websiteId}/session-data/property-series is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` owns website2 and is a team member; admin would bypass both permission checks.
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const seriesPath = (websiteId: string) =>
        `/api/websites/${websiteId}/session-data/property-series`;
      // The query is validated before the permission check.
      const query = {
        params: dateRange(seed, { propertyName: 'plan' }),
      };

      const hostileOwned = await viewer.get(seriesPath(seed.website2.id), query);
      const hostileTeam = await viewer.get(seriesPath(teamWebsite.id), query);
      const owner = await user.get(seriesPath(seed.website2.id), query);
      const collaborator = await user.get(seriesPath(teamWebsite.id), query);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
    } finally {
      await deleteWebsite(admin, teamWebsite.id);
    }
  });

  test('GET /api/websites/{websiteId}/session-data/stats is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` owns website2 and is a team member; admin would bypass both permission checks.
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const statsPath = (websiteId: string) => `/api/websites/${websiteId}/session-data/stats`;
      // The query is validated before the permission check.
      const query = {
        params: dateRange(seed, { propertyName: 'plan' }),
      };

      const hostileOwned = await viewer.get(statsPath(seed.website2.id), query);
      const hostileTeam = await viewer.get(statsPath(teamWebsite.id), query);
      const owner = await user.get(statsPath(seed.website2.id), query);
      const collaborator = await user.get(statsPath(teamWebsite.id), query);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
    } finally {
      await deleteWebsite(admin, teamWebsite.id);
    }
  });

  test('GET /api/websites/{websiteId}/session-data/values is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` owns website2 and is a team member; admin would bypass both permission checks.
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const valuesPath = (websiteId: string) => `/api/websites/${websiteId}/session-data/values`;
      // The query is validated before the permission check.
      const query = {
        params: dateRange(seed, { propertyName: 'plan' }),
      };

      const hostileOwned = await viewer.get(valuesPath(seed.website2.id), query);
      const hostileTeam = await viewer.get(valuesPath(teamWebsite.id), query);
      const owner = await user.get(valuesPath(seed.website2.id), query);
      const collaborator = await user.get(valuesPath(teamWebsite.id), query);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
    } finally {
      await deleteWebsite(admin, teamWebsite.id);
    }
  });

  test('GET /api/websites/{websiteId}/sessions is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` owns website2 and is a team member; admin would bypass both permission checks.
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const sessionsPath = (websiteId: string) => `/api/websites/${websiteId}/sessions`;
      // The query is validated before the permission check.
      const query = { params: dateRange(seed) };

      const hostileOwned = await viewer.get(sessionsPath(seed.website2.id), query);
      const hostileTeam = await viewer.get(sessionsPath(teamWebsite.id), query);
      const owner = await user.get(sessionsPath(seed.website2.id), query);
      const collaborator = await user.get(sessionsPath(teamWebsite.id), query);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
    } finally {
      await deleteWebsite(admin, teamWebsite.id);
    }
  });

  test('GET /api/websites/{websiteId}/sessions/stats is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const statsPath = (websiteId: string) => `/api/websites/${websiteId}/sessions/stats`;
      const query = { params: dateRange(seed) };

      const hostileOwned = await viewer.get(statsPath(seed.website2.id), query);
      const hostileTeam = await viewer.get(statsPath(teamWebsite.id), query);
      const owner = await user.get(statsPath(seed.website2.id), query);
      const collaborator = await user.get(statsPath(teamWebsite.id), query);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
    } finally {
      await deleteWebsite(admin, teamWebsite.id);
    }
  });

  test('GET /api/websites/{websiteId}/sessions/weekly is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const weeklyPath = (websiteId: string) => `/api/websites/${websiteId}/sessions/weekly`;
      const query = { params: dateRange(seed, { timezone: TIMEZONE }) };

      const hostileOwned = await viewer.get(weeklyPath(seed.website2.id), query);
      const hostileTeam = await viewer.get(weeklyPath(teamWebsite.id), query);
      const owner = await user.get(weeklyPath(seed.website2.id), query);
      const collaborator = await user.get(weeklyPath(teamWebsite.id), query);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
    } finally {
      await deleteWebsite(admin, teamWebsite.id);
    }
  });

  test('GET /api/websites/{websiteId}/sessions/{sessionId}/properties is limited to the owner and team members', async ({
    admin,
    api,
    user,
    viewer,
    seed,
  }) => {
    test.skip(seed.db === 'clickhouse', 'Session properties requires relational storage');

    const ownedWebsite = await createWebsite(user);
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const propertiesPath = (websiteId: string, sessionId: string) =>
        `/api/websites/${websiteId}/sessions/${sessionId}/properties`;
      const createSession = async (websiteId: string, ip: string) => {
        const sent = await api.post('/api/send', {
          type: 'event',
          payload: {
            website: websiteId,
            hostname: 'x.test',
            url: '/',
            ip,
            userAgent: PERSONAS[0].userAgent,
          },
        });
        assertStatus(sent, 200, 'send event');

        let sessionId = '';
        await expect
          .poll(
            async () => {
              const sessions = await admin.get(`/api/websites/${websiteId}/sessions`, {
                params: { startAt: Date.now() - 60 * 60 * 1000, endAt: Date.now() },
              });
              sessionId = sessions.body?.data?.[0]?.id ?? '';
              return sessionId;
            },
            { timeout: 15_000 },
          )
          .not.toBe('');

        return propertiesPath(websiteId, sessionId);
      };

      const owned = await createSession(ownedWebsite.id, '10.0.9.51');
      const shared = await createSession(teamWebsite.id, '10.0.9.52');

      const hostileOwned = await viewer.get(owned);
      const hostileTeam = await viewer.get(shared);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);

      const owner = await user.get(owned);
      const collaborator = await user.get(shared);

      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
    } finally {
      for (const { id } of [ownedWebsite, teamWebsite]) {
        await deleteWebsite(admin, id);
      }
    }
  });

  test('GET /api/websites/{websiteId}/sessions/{sessionId} is limited to the owner and team members', async ({
    admin,
    api,
    user,
    viewer,
    seed,
  }) => {
    test.skip(seed.db === 'clickhouse', 'Session retrieval requires relational storage');

    const ownedWebsite = await createWebsite(user);
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const sessionPath = (websiteId: string, sessionId: string) =>
        `/api/websites/${websiteId}/sessions/${sessionId}`;
      const createSession = async (websiteId: string, ip: string) => {
        const sent = await api.post('/api/send', {
          type: 'event',
          payload: {
            website: websiteId,
            hostname: 'x.test',
            url: '/',
            ip,
            userAgent: PERSONAS[0].userAgent,
          },
        });
        assertStatus(sent, 200, 'send event');

        let sessionId = '';
        await expect
          .poll(
            async () => {
              const sessions = await admin.get(`/api/websites/${websiteId}/sessions`, {
                params: { startAt: Date.now() - 60 * 60 * 1000, endAt: Date.now() },
              });
              sessionId = sessions.body?.data?.[0]?.id ?? '';
              return sessionId;
            },
            { timeout: 15_000 },
          )
          .not.toBe('');

        return sessionPath(websiteId, sessionId);
      };

      const owned = await createSession(ownedWebsite.id, '10.0.9.31');
      const shared = await createSession(teamWebsite.id, '10.0.9.32');

      const hostileOwned = await viewer.get(owned);
      const hostileTeam = await viewer.get(shared);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);

      const owner = await user.get(owned);
      const collaborator = await user.get(shared);

      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
    } finally {
      for (const { id } of [ownedWebsite, teamWebsite]) {
        await deleteWebsite(admin, id);
      }
    }
  });

  test('GET /api/websites/{websiteId}/sessions/{sessionId}/activity is limited to the owner and team members', async ({
    admin,
    api,
    user,
    viewer,
    seed,
  }) => {
    test.skip(seed.db === 'clickhouse', 'Session activity requires relational storage');

    const ownedWebsite = await createWebsite(user);
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const activityPath = (websiteId: string, sessionId: string) =>
        `/api/websites/${websiteId}/sessions/${sessionId}/activity`;
      const createSession = async (websiteId: string, ip: string) => {
        const sent = await api.post('/api/send', {
          type: 'event',
          payload: {
            website: websiteId,
            hostname: 'x.test',
            url: '/',
            ip,
            userAgent: PERSONAS[0].userAgent,
          },
        });
        assertStatus(sent, 200, 'send event');

        let sessionId = '';
        await expect
          .poll(
            async () => {
              const sessions = await admin.get(`/api/websites/${websiteId}/sessions`, {
                params: { startAt: Date.now() - 60 * 60 * 1000, endAt: Date.now() },
              });
              sessionId = sessions.body?.data?.[0]?.id ?? '';
              return sessionId;
            },
            { timeout: 15_000 },
          )
          .not.toBe('');

        return activityPath(websiteId, sessionId);
      };

      const owned = await createSession(ownedWebsite.id, '10.0.9.41');
      const shared = await createSession(teamWebsite.id, '10.0.9.42');
      const query = { params: { startAt: Date.now() - 60 * 60 * 1000, endAt: Date.now() } };

      const hostileOwned = await viewer.get(owned, query);
      const hostileTeam = await viewer.get(shared, query);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);

      const owner = await user.get(owned, query);
      const collaborator = await user.get(shared, query);

      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
    } finally {
      for (const { id } of [ownedWebsite, teamWebsite]) {
        await deleteWebsite(admin, id);
      }
    }
  });

  test('GET /api/websites/{websiteId}/sessions/{sessionId}/replays is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` owns website2 and is a team member; admin would bypass both permission checks.
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      // The route does not look the session up, so any session id reaches the permission check.
      const replaysPath = (websiteId: string) =>
        `/api/websites/${websiteId}/sessions/${seed.data.replaySessionId}/replays`;
      // The query is validated before the permission check.
      const query = { params: dateRange(seed) };

      const hostileOwned = await viewer.get(replaysPath(seed.website2.id), query);
      const hostileTeam = await viewer.get(replaysPath(teamWebsite.id), query);
      const owner = await user.get(replaysPath(seed.website2.id), query);
      const collaborator = await user.get(replaysPath(teamWebsite.id), query);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
    } finally {
      await deleteWebsite(admin, teamWebsite.id);
    }
  });

  test('DELETE /api/websites/{websiteId}/sessions/{sessionId} is limited to the owner and team members', async ({
    admin,
    api,
    user,
    viewer,
    seed,
  }) => {
    test.skip(seed.db === 'clickhouse', 'Session deletion requires relational storage');

    // `user` is a team member; admin would bypass the permission check. Deleting the throwaway
    // websites also removes any sessions left on them.
    const ownedWebsite = await createWebsite(user);
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const sessionPath = (websiteId: string, sessionId: string) =>
        `/api/websites/${websiteId}/sessions/${sessionId}`;
      const createSession = async (websiteId: string, ip: string) => {
        const sent = await api.post('/api/send', {
          type: 'event',
          payload: {
            website: websiteId,
            hostname: 'x.test',
            url: '/',
            ip,
            userAgent: PERSONAS[0].userAgent,
          },
        });
        assertStatus(sent, 200, 'send event');

        let sessionId = '';
        await expect
          .poll(
            async () => {
              const sessions = await admin.get(`/api/websites/${websiteId}/sessions`, {
                params: { startAt: Date.now() - 60 * 60 * 1000, endAt: Date.now() },
              });
              sessionId = sessions.body?.data?.[0]?.id ?? '';
              return sessionId;
            },
            { timeout: 15_000 },
          )
          .not.toBe('');

        return sessionPath(websiteId, sessionId);
      };

      const owned = await createSession(ownedWebsite.id, '10.0.9.21');
      const shared = await createSession(teamWebsite.id, '10.0.9.22');

      const hostileOwned = await viewer.del(owned);
      const hostileTeam = await viewer.del(shared);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect((await admin.get(owned)).status).toBe(200);
      expect((await admin.get(shared)).status).toBe(200);

      const owner = await user.del(owned);
      const collaborator = await user.del(shared);

      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
      expect((await admin.get(owned)).status).toBe(404);
      expect((await admin.get(shared)).status).toBe(404);
    } finally {
      for (const { id } of [ownedWebsite, teamWebsite]) {
        await deleteWebsite(admin, id);
      }
    }
  });

  test('POST /api/websites/{websiteId}/goals/{goalId} is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` is a team member; admin would bypass the permission check. Deleting the throwaway
    // websites also removes the goals created on them.
    const ownedWebsite = await createWebsite(user);
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });
    const adminWebsite = await createWebsite(admin);
    const otherTeam = await createTeam(admin);
    const otherTeamWebsite = await createWebsite(admin, { teamId: otherTeam.id });

    try {
      const parameters = { type: 'path', value: '/' };
      const goalPath = (websiteId: string, goalId: string) =>
        `/api/websites/${websiteId}/goals/${goalId}`;
      const createGoal = async (websiteId: string) => {
        const name = uniqueName('goal');
        const response = await admin.post(`/api/websites/${websiteId}/goals`, { name, parameters });
        const { id } = assertStatus(response, 200, 'create goal').body;

        return { id: id as string, name, path: goalPath(websiteId, id) };
      };

      const owned = await createGoal(ownedWebsite.id);
      const shared = await createGoal(teamWebsite.id);
      const adminOwned = await createGoal(adminWebsite.id);
      const otherTeamOwned = await createGoal(otherTeamWebsite.id);
      // The body is validated before the permission check.
      const payload = { name: uniqueName('authz'), parameters };

      const hostileOwned = await viewer.post(owned.path, payload);
      const hostileTeam = await viewer.post(shared.path, payload);
      // `viewer` is rejected for its view-only role alone, so these check ownership and membership.
      const nonOwner = await user.post(adminOwned.path, payload);
      const nonMember = await user.post(otherTeamOwned.path, payload);
      // Another website's goal is not reachable through a website the caller owns.
      const swapped = await user.post(goalPath(ownedWebsite.id, adminOwned.id), payload);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(nonOwner.status).toBe(401);
      expect(nonMember.status).toBe(401);
      expect(swapped.status).toBe(404);

      for (const { path, name } of [owned, shared, adminOwned, otherTeamOwned]) {
        expect((await admin.get(path)).body.name).toBe(name);
      }

      const owner = await user.post(owned.path, payload);
      const collaborator = await user.post(shared.path, payload);

      expect(owner.status).toBe(200);
      expect(owner.body).toMatchObject({ id: owned.id, name: payload.name });
      expect(collaborator.status).toBe(200);
      expect(collaborator.body).toMatchObject({ id: shared.id, name: payload.name });
    } finally {
      for (const { id } of [ownedWebsite, teamWebsite, adminWebsite, otherTeamWebsite]) {
        await deleteWebsite(admin, id);
      }
      await deleteTeam(admin, otherTeam.id);
    }
  });

  test('POST /api/websites/{websiteId}/goals/{goalId} denies a hostile user swapping in another parent website', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // The viewer owns nothing, so its "own" parents are websites it has no access to. Deleting the
    // throwaway websites also removes the goals created on them.
    let personalWebsiteId = '';
    let otherWebsiteId = '';

    try {
      personalWebsiteId = (await createWebsite(user)).id;
      otherWebsiteId = (await createWebsite(admin)).id;

      const parameters = { type: 'path', value: '/' };
      const created = await user.post(`/api/websites/${personalWebsiteId}/goals`, {
        name: uniqueName('goal'),
        parameters,
      });
      const { id: goalId, name } = assertStatus(created, 200, 'create goal').body;
      const ownedPath = `/api/websites/${personalWebsiteId}/goals/${goalId}`;
      const hostileName = uniqueName('hostile');

      for (const parentId of [seed.website.id, otherWebsiteId, UNKNOWN_UUID]) {
        const swapped = await viewer.post(`/api/websites/${parentId}/goals/${goalId}`, {
          name: hostileName,
          parameters: { type: 'path', value: '/hostile' },
        });

        expect([401, 404]).toContain(swapped.status);
        expect(swapped.text).not.toContain(name);
      }

      // The owner's goal is unchanged after the denied writes.
      const after = await user.get(ownedPath);

      expect(after.status).toBe(200);
      expect(after.body).toMatchObject({
        id: goalId,
        websiteId: personalWebsiteId,
        name,
        parameters,
      });
      expect(after.body.name).not.toBe(hostileName);
    } finally {
      for (const id of [personalWebsiteId, otherWebsiteId]) {
        if (id) {
          await deleteWebsite(admin, id);
        }
      }
    }
  });

  test('POST /api/websites/{websiteId}/goals/{goalId} denies an attacker who owns the swapped-in parent website', async ({
    admin,
    api,
    user,
  }) => {
    const attackerUser = await createUser(admin);
    let attackerWebsiteId = '';
    let ownerWebsiteId = '';

    try {
      const attacker = api.bearer(
        await login(api, { username: attackerUser.username, password: attackerUser.password }),
      );

      attackerWebsiteId = (await createWebsite(attacker)).id;
      ownerWebsiteId = (await createWebsite(user)).id;

      const parameters = { type: 'path', value: '/' };

      // The attacker really controls its own parent: it can create and update a goal there.
      const ownGoal = await attacker.post(`/api/websites/${attackerWebsiteId}/goals`, {
        name: uniqueName('goal'),
        parameters,
      });
      const { id: ownGoalId } = assertStatus(ownGoal, 200, 'create attacker goal').body;
      const ownUpdate = await attacker.post(
        `/api/websites/${attackerWebsiteId}/goals/${ownGoalId}`,
        { name: uniqueName('own-changed'), parameters },
      );

      expect(ownUpdate.status).toBe(200);

      const created = await user.post(`/api/websites/${ownerWebsiteId}/goals`, {
        name: uniqueName('goal'),
        parameters,
      });
      const { id: goalId, name } = assertStatus(created, 200, 'create goal').body;
      const ownerPath = `/api/websites/${ownerWebsiteId}/goals/${goalId}`;
      const owned = await user.get(ownerPath);

      expect(owned.status).toBe(200);

      const change = {
        name: uniqueName('changed'),
        parameters: { type: 'path', value: '/changed' },
      };
      const swapped = await attacker.post(
        `/api/websites/${attackerWebsiteId}/goals/${goalId}`,
        change,
      );

      expect([401, 404]).toContain(swapped.status);
      expect(swapped.text).not.toContain(name);
      expect(swapped.text).not.toContain(change.name);
      expect(swapped.text).not.toContain(ownerWebsiteId);

      // The owner's goal is unchanged after the denied write.
      const after = await user.get(ownerPath);

      expect(after.status).toBe(200);
      expect(after.body).toEqual(owned.body);
      expect(after.body).toMatchObject({
        id: goalId,
        websiteId: ownerWebsiteId,
        name,
        parameters,
      });
    } finally {
      for (const id of [attackerWebsiteId, ownerWebsiteId]) {
        if (id) {
          await deleteWebsite(admin, id);
        }
      }

      await deleteUser(admin, attackerUser.id);
    }
  });

  test('DELETE /api/websites/{websiteId}/goals/{goalId} denies a hostile user swapping in another parent website', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // The viewer owns nothing, so its "own" parents are websites it has no access to. Deleting the
    // throwaway websites also removes the goals created on them.
    let personalWebsiteId = '';
    let otherWebsiteId = '';

    try {
      personalWebsiteId = (await createWebsite(user)).id;
      otherWebsiteId = (await createWebsite(admin)).id;

      const created = await user.post(`/api/websites/${personalWebsiteId}/goals`, {
        name: uniqueName('goal'),
        parameters: { type: 'path', value: '/' },
      });
      const { id: goalId, name } = assertStatus(created, 200, 'create goal').body;
      const ownedPath = `/api/websites/${personalWebsiteId}/goals/${goalId}`;

      for (const parentId of [seed.website.id, otherWebsiteId, UNKNOWN_UUID]) {
        const swapped = await viewer.del(`/api/websites/${parentId}/goals/${goalId}`);

        expect([401, 404]).toContain(swapped.status);
        expect(swapped.text).not.toContain(name);
      }

      // The owner's goal still exists and is unchanged after the denied deletes.
      const after = await user.get(ownedPath);

      expect(after.status).toBe(200);
      expect(after.body).toMatchObject({
        id: goalId,
        websiteId: personalWebsiteId,
        name,
        parameters: { type: 'path', value: '/' },
      });
    } finally {
      for (const id of [personalWebsiteId, otherWebsiteId]) {
        if (id) {
          await deleteWebsite(admin, id);
        }
      }
    }
  });

  test('DELETE /api/websites/{websiteId}/goals/{goalId} denies an attacker who owns the swapped-in parent website', async ({
    admin,
    api,
    user,
  }) => {
    const attackerUser = await createUser(admin);
    let attackerWebsiteId = '';
    let ownerWebsiteId = '';

    try {
      const attacker = api.bearer(
        await login(api, { username: attackerUser.username, password: attackerUser.password }),
      );

      attackerWebsiteId = (await createWebsite(attacker)).id;
      ownerWebsiteId = (await createWebsite(user)).id;

      // The attacker really controls its own parent: it can create and delete a goal there.
      const ownGoal = await attacker.post(`/api/websites/${attackerWebsiteId}/goals`, {
        name: uniqueName('goal'),
        parameters: { type: 'path', value: '/' },
      });
      const { id: ownGoalId } = assertStatus(ownGoal, 200, 'create attacker goal').body;
      const ownDelete = await attacker.del(`/api/websites/${attackerWebsiteId}/goals/${ownGoalId}`);

      expect(ownDelete.status).toBe(200);

      const created = await user.post(`/api/websites/${ownerWebsiteId}/goals`, {
        name: uniqueName('goal'),
        parameters: { type: 'path', value: '/' },
      });
      const { id: goalId, name } = assertStatus(created, 200, 'create goal').body;
      const ownerPath = `/api/websites/${ownerWebsiteId}/goals/${goalId}`;
      const owned = await user.get(ownerPath);

      expect(owned.status).toBe(200);

      const swapped = await attacker.del(`/api/websites/${attackerWebsiteId}/goals/${goalId}`);

      expect([401, 404]).toContain(swapped.status);
      expect(swapped.text).not.toContain(name);
      expect(swapped.text).not.toContain(ownerWebsiteId);

      // The owner's goal still exists and is unchanged after the denied delete.
      const after = await user.get(ownerPath);

      expect(after.status).toBe(200);
      expect(after.body).toEqual(owned.body);
      expect(after.body).toMatchObject({
        id: goalId,
        websiteId: ownerWebsiteId,
        name,
        parameters: { type: 'path', value: '/' },
      });
    } finally {
      for (const id of [attackerWebsiteId, ownerWebsiteId]) {
        if (id) {
          await deleteWebsite(admin, id);
        }
      }

      await deleteUser(admin, attackerUser.id);
    }
  });

  test('GET /api/websites/{websiteId}/goals/{goalId} denies a hostile user swapping in another parent website', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // The viewer owns nothing, so its "own" parents are websites it has no access to. Deleting the
    // throwaway websites also removes the goals created on them.
    let personalWebsiteId = '';
    let otherWebsiteId = '';

    try {
      personalWebsiteId = (await createWebsite(user)).id;
      otherWebsiteId = (await createWebsite(admin)).id;

      const created = await user.post(`/api/websites/${personalWebsiteId}/goals`, {
        name: uniqueName('goal'),
        parameters: { type: 'path', value: '/' },
      });
      const { id: goalId, name } = assertStatus(created, 200, 'create goal').body;
      const ownedPath = `/api/websites/${personalWebsiteId}/goals/${goalId}`;

      for (const parentId of [seed.website.id, otherWebsiteId, UNKNOWN_UUID]) {
        const swapped = await viewer.get(`/api/websites/${parentId}/goals/${goalId}`);

        expect([401, 404]).toContain(swapped.status);
        expect(swapped.text).not.toContain(name);
      }

      // The owner's goal is readable and unchanged after the denied reads.
      const after = await user.get(ownedPath);

      expect(after.status).toBe(200);
      expect(after.body).toMatchObject({
        id: goalId,
        websiteId: personalWebsiteId,
        name,
        parameters: { type: 'path', value: '/' },
      });
    } finally {
      for (const id of [personalWebsiteId, otherWebsiteId]) {
        if (id) {
          await deleteWebsite(admin, id);
        }
      }
    }
  });

  test('GET /api/websites/{websiteId}/goals/{goalId} denies an attacker who owns the swapped-in parent website', async ({
    admin,
    api,
    user,
  }) => {
    const attackerUser = await createUser(admin);
    let attackerWebsiteId = '';
    let ownerWebsiteId = '';

    try {
      const attacker = api.bearer(
        await login(api, { username: attackerUser.username, password: attackerUser.password }),
      );

      attackerWebsiteId = (await createWebsite(attacker)).id;
      ownerWebsiteId = (await createWebsite(user)).id;

      // The attacker really controls its own parent: it can create and read a goal there.
      const ownGoal = await attacker.post(`/api/websites/${attackerWebsiteId}/goals`, {
        name: uniqueName('goal'),
        parameters: { type: 'path', value: '/' },
      });
      const { id: ownGoalId } = assertStatus(ownGoal, 200, 'create attacker goal').body;
      const ownRead = await attacker.get(`/api/websites/${attackerWebsiteId}/goals/${ownGoalId}`);

      expect(ownRead.status).toBe(200);

      const created = await user.post(`/api/websites/${ownerWebsiteId}/goals`, {
        name: uniqueName('goal'),
        parameters: { type: 'path', value: '/' },
      });
      const { id: goalId, name } = assertStatus(created, 200, 'create goal').body;
      const ownerPath = `/api/websites/${ownerWebsiteId}/goals/${goalId}`;
      const owned = await user.get(ownerPath);

      expect(owned.status).toBe(200);

      const swapped = await attacker.get(`/api/websites/${attackerWebsiteId}/goals/${goalId}`);

      expect([401, 404]).toContain(swapped.status);
      expect(swapped.text).not.toContain(name);
      expect(swapped.text).not.toContain(ownerWebsiteId);

      // The owner's goal is readable and unchanged after the denied read.
      const after = await user.get(ownerPath);

      expect(after.status).toBe(200);
      expect(after.body).toEqual(owned.body);
      expect(after.body).toMatchObject({
        id: goalId,
        websiteId: ownerWebsiteId,
        name,
        parameters: { type: 'path', value: '/' },
      });
    } finally {
      for (const id of [attackerWebsiteId, ownerWebsiteId]) {
        if (id) {
          await deleteWebsite(admin, id);
        }
      }

      await deleteUser(admin, attackerUser.id);
    }
  });

  test('GET /api/websites/{websiteId}/goals/{goalId}/breakdown denies a hostile user swapping in another parent website', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // The viewer owns nothing, so its "own" parents are websites it has no access to. Deleting the
    // throwaway websites also removes the goals created on them.
    let personalWebsiteId = '';
    let otherWebsiteId = '';

    try {
      personalWebsiteId = (await createWebsite(user)).id;
      otherWebsiteId = (await createWebsite(admin)).id;

      const created = await user.post(`/api/websites/${personalWebsiteId}/goals`, {
        name: uniqueName('goal'),
        parameters: { type: 'path', value: '/' },
      });
      const { id: goalId, name } = assertStatus(created, 200, 'create goal').body;
      const ownedPath = `/api/websites/${personalWebsiteId}/goals/${goalId}`;
      // The query is validated before the permission check.
      const query = { params: dateRange(seed, { field: 'browser' }) };

      for (const parentId of [seed.website.id, otherWebsiteId, UNKNOWN_UUID]) {
        const swapped = await viewer.get(
          `/api/websites/${parentId}/goals/${goalId}/breakdown`,
          query,
        );

        expect([401, 404]).toContain(swapped.status);
        expect(swapped.text).not.toContain(name);
      }

      // The owner's goal is unchanged after the denied reads.
      const after = await user.get(ownedPath);

      expect(after.status).toBe(200);
      expect(after.body).toMatchObject({
        id: goalId,
        websiteId: personalWebsiteId,
        name,
        parameters: { type: 'path', value: '/' },
      });
    } finally {
      for (const id of [personalWebsiteId, otherWebsiteId]) {
        if (id) {
          await deleteWebsite(admin, id);
        }
      }
    }
  });

  test('GET /api/websites/{websiteId}/goals/{goalId}/breakdown denies an attacker who owns the swapped-in parent website', async ({
    admin,
    api,
    user,
    seed,
  }) => {
    const attackerUser = await createUser(admin);
    let attackerWebsiteId = '';
    let ownerWebsiteId = '';

    try {
      const attacker = api.bearer(
        await login(api, { username: attackerUser.username, password: attackerUser.password }),
      );

      attackerWebsiteId = (await createWebsite(attacker)).id;
      ownerWebsiteId = (await createWebsite(user)).id;
      // The query is validated before the permission check.
      const query = { params: dateRange(seed, { field: 'browser' }) };

      // The attacker really controls its own parent: it can create and read a goal breakdown there.
      const ownGoal = await attacker.post(`/api/websites/${attackerWebsiteId}/goals`, {
        name: uniqueName('goal'),
        parameters: { type: 'path', value: '/' },
      });
      const { id: ownGoalId } = assertStatus(ownGoal, 200, 'create attacker goal').body;
      const ownRead = await attacker.get(
        `/api/websites/${attackerWebsiteId}/goals/${ownGoalId}/breakdown`,
        query,
      );

      expect(ownRead.status).toBe(200);

      const created = await user.post(`/api/websites/${ownerWebsiteId}/goals`, {
        name: uniqueName('goal'),
        parameters: { type: 'path', value: '/' },
      });
      const { id: goalId, name } = assertStatus(created, 200, 'create goal').body;
      const ownerPath = `/api/websites/${ownerWebsiteId}/goals/${goalId}`;
      const owned = await user.get(`${ownerPath}/breakdown`, query);

      expect(owned.status).toBe(200);

      const swapped = await attacker.get(
        `/api/websites/${attackerWebsiteId}/goals/${goalId}/breakdown`,
        query,
      );

      expect([401, 404]).toContain(swapped.status);
      expect(swapped.text).not.toContain(name);
      expect(swapped.text).not.toContain(ownerWebsiteId);

      // The owner's goal is readable and unchanged after the denied read.
      const after = await user.get(ownerPath);

      expect(after.status).toBe(200);
      expect(after.body).toMatchObject({
        id: goalId,
        websiteId: ownerWebsiteId,
        name,
        parameters: { type: 'path', value: '/' },
      });
    } finally {
      for (const id of [attackerWebsiteId, ownerWebsiteId]) {
        if (id) {
          await deleteWebsite(admin, id);
        }
      }

      await deleteUser(admin, attackerUser.id);
    }
  });

  test('GET /api/websites/{websiteId}/goals/{goalId}/breakdown is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` is a team member; admin would bypass the permission check. Deleting the throwaway
    // websites also removes the goals created on them.
    const ownedWebsite = await createWebsite(user);
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });
    const adminWebsite = await createWebsite(admin);

    try {
      const breakdownPath = (websiteId: string, goalId: string) =>
        `/api/websites/${websiteId}/goals/${goalId}/breakdown`;
      const createGoal = async (websiteId: string) => {
        const response = await admin.post(`/api/websites/${websiteId}/goals`, {
          name: uniqueName('goal'),
          parameters: { type: 'path', value: '/' },
        });
        const { id } = assertStatus(response, 200, 'create goal').body;

        return { id: id as string, path: breakdownPath(websiteId, id) };
      };

      const owned = await createGoal(ownedWebsite.id);
      const shared = await createGoal(teamWebsite.id);
      const adminOwned = await createGoal(adminWebsite.id);
      // The query is validated before the permission check.
      const query = { params: dateRange(seed, { field: 'browser' }) };

      const hostileOwned = await viewer.get(owned.path, query);
      const hostileTeam = await viewer.get(shared.path, query);
      // Another website's goal is not reachable through a website the caller owns.
      const swapped = await user.get(breakdownPath(ownedWebsite.id, adminOwned.id), query);
      const owner = await user.get(owned.path, query);
      const collaborator = await user.get(shared.path, query);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(swapped.status).toBe(404);
      expect(owner.status).toBe(200);
      expect(owner.body).toEqual([]);
      expect(collaborator.status).toBe(200);
      expect(collaborator.body).toEqual([]);
    } finally {
      for (const { id } of [ownedWebsite, teamWebsite, adminWebsite]) {
        await deleteWebsite(admin, id);
      }
    }
  });

  test('GET /api/websites/{websiteId}/goals/{goalId}/breakdown denies a user removed from the team and keeps the goal', async ({
    admin,
    api,
    seed,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;
      const goalRes = await admin.post(`/api/websites/${sharedId}/goals`, {
        name: uniqueName('ex-member'),
        parameters: { type: 'path', value: '/' },
      });
      const goalId = assertStatus(goalRes, 200, 'create goal').body.id;
      const goalPath = `/api/websites/${sharedId}/goals/${goalId}`;
      const path = `${goalPath}/breakdown`;
      const query = { params: dateRange(seed, { field: 'browser' }) };

      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can read the breakdown on the team website.
      const allowed = await member.get(path, query);
      expect(allowed.status).toBe(200);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(goalPath);
      const denied = await member.get(path, query);
      // A write with the stale login is denied too, so the goal can only be unchanged by denial.
      const deniedWrite = await member.post(goalPath, {
        name: uniqueName('ex-member-renamed'),
        parameters: { type: 'path', value: '/changed' },
      });
      const after = await admin.get(goalPath);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(deniedWrite.status).toBe(401);
      // The goal is unchanged after the denied write.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('GET /api/websites/{websiteId}/goals/{goalId}/chart is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` is a team member; admin would bypass the permission check. Deleting the throwaway
    // websites also removes the goals created on them.
    const ownedWebsite = await createWebsite(user);
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });
    const adminWebsite = await createWebsite(admin);

    try {
      const chartPath = (websiteId: string, goalId: string) =>
        `/api/websites/${websiteId}/goals/${goalId}/chart`;
      const createGoal = async (websiteId: string) => {
        const response = await admin.post(`/api/websites/${websiteId}/goals`, {
          name: uniqueName('goal'),
          parameters: { type: 'path', value: '/' },
        });
        const { id } = assertStatus(response, 200, 'create goal').body;

        return { id: id as string, path: chartPath(websiteId, id) };
      };

      const owned = await createGoal(ownedWebsite.id);
      const shared = await createGoal(teamWebsite.id);
      const adminOwned = await createGoal(adminWebsite.id);
      // The query is validated before the permission check.
      const query = { params: dateRange(seed) };

      const hostileOwned = await viewer.get(owned.path, query);
      const hostileTeam = await viewer.get(shared.path, query);
      // Another website's goal is not reachable through a website the caller owns.
      const swapped = await user.get(chartPath(ownedWebsite.id, adminOwned.id), query);
      const owner = await user.get(owned.path, query);
      const collaborator = await user.get(shared.path, query);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(swapped.status).toBe(404);
      expect(owner.status).toBe(200);
      expect(owner.body).toEqual([]);
      expect(collaborator.status).toBe(200);
      expect(collaborator.body).toEqual([]);
    } finally {
      for (const { id } of [ownedWebsite, teamWebsite, adminWebsite]) {
        await deleteWebsite(admin, id);
      }
    }
  });

  test('GET /api/websites/{websiteId}/goals/{goalId}/chart denies an attacker who owns the swapped-in parent website', async ({
    admin,
    api,
    user,
    seed,
  }) => {
    const attackerUser = await createUser(admin);
    let attackerWebsiteId = '';
    let ownerWebsiteId = '';

    try {
      const attacker = api.bearer(
        await login(api, { username: attackerUser.username, password: attackerUser.password }),
      );

      attackerWebsiteId = (await createWebsite(attacker)).id;
      ownerWebsiteId = (await createWebsite(user)).id;
      // The query is validated before the permission check.
      const query = { params: dateRange(seed, { field: 'browser' }) };

      // The attacker really controls its own parent: it can create and read a goal chart there.
      const ownGoal = await attacker.post(`/api/websites/${attackerWebsiteId}/goals`, {
        name: uniqueName('goal'),
        parameters: { type: 'path', value: '/' },
      });
      const { id: ownGoalId } = assertStatus(ownGoal, 200, 'create attacker goal').body;
      const ownRead = await attacker.get(
        `/api/websites/${attackerWebsiteId}/goals/${ownGoalId}/chart`,
        query,
      );

      expect(ownRead.status).toBe(200);

      const created = await user.post(`/api/websites/${ownerWebsiteId}/goals`, {
        name: uniqueName('goal'),
        parameters: { type: 'path', value: '/' },
      });
      const { id: goalId, name } = assertStatus(created, 200, 'create goal').body;
      const ownerPath = `/api/websites/${ownerWebsiteId}/goals/${goalId}`;
      const owned = await user.get(`${ownerPath}/chart`, query);

      expect(owned.status).toBe(200);

      const swapped = await attacker.get(
        `/api/websites/${attackerWebsiteId}/goals/${goalId}/chart`,
        query,
      );

      expect([401, 404]).toContain(swapped.status);
      expect(swapped.text).not.toContain(name);
      expect(swapped.text).not.toContain(ownerWebsiteId);

      // The owner's goal is readable and unchanged after the denied read.
      const after = await user.get(ownerPath);

      expect(after.status).toBe(200);
      expect(after.body).toMatchObject({
        id: goalId,
        websiteId: ownerWebsiteId,
        name,
        parameters: { type: 'path', value: '/' },
      });
    } finally {
      for (const id of [attackerWebsiteId, ownerWebsiteId]) {
        if (id) {
          await deleteWebsite(admin, id);
        }
      }

      await deleteUser(admin, attackerUser.id);
    }
  });

  test('GET /api/websites/{websiteId}/goals/{goalId}/chart denies a user removed from the team and keeps the goal', async ({
    admin,
    api,
    seed,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;
      const goalRes = await admin.post(`/api/websites/${sharedId}/goals`, {
        name: uniqueName('ex-member'),
        parameters: { type: 'path', value: '/' },
      });
      const goalId = assertStatus(goalRes, 200, 'create goal').body.id;
      const goalPath = `/api/websites/${sharedId}/goals/${goalId}`;
      const path = `${goalPath}/chart`;
      const query = { params: dateRange(seed) };

      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can read the chart on the team website.
      const allowed = await member.get(path, query);
      expect(allowed.status).toBe(200);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(goalPath);
      const denied = await member.get(path, query);
      // A write with the stale login is denied too, so the goal can only be unchanged by denial.
      const deniedWrite = await member.post(goalPath, {
        name: uniqueName('ex-member-renamed'),
        parameters: { type: 'path', value: '/changed' },
      });
      const after = await admin.get(goalPath);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(deniedWrite.status).toBe(401);
      // The goal is unchanged after the denied write.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('GET /api/websites/{websiteId}/goals/{goalId}/summary denies a user removed from the team and keeps the goal', async ({
    admin,
    api,
    seed,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;
      const goalRes = await admin.post(`/api/websites/${sharedId}/goals`, {
        name: uniqueName('ex-member'),
        parameters: { type: 'path', value: '/' },
      });
      const goalId = assertStatus(goalRes, 200, 'create goal').body.id;
      const goalPath = `/api/websites/${sharedId}/goals/${goalId}`;
      const path = `${goalPath}/summary`;
      const query = { params: dateRange(seed) };

      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can read the summary on the team website.
      const allowed = await member.get(path, query);
      expect(allowed.status).toBe(200);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(goalPath);
      const denied = await member.get(path, query);
      // A write with the stale login is denied too, so the goal can only be unchanged by denial.
      const deniedWrite = await member.post(goalPath, {
        name: uniqueName('ex-member-renamed'),
        parameters: { type: 'path', value: '/changed' },
      });
      const after = await admin.get(goalPath);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(deniedWrite.status).toBe(401);
      // The goal is unchanged after the denied write.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('GET /api/websites/{websiteId}/goals/{goalId}/summary is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` is a team member; admin would bypass the permission check. Deleting the throwaway
    // websites also removes the goals created on them.
    const ownedWebsite = await createWebsite(user);
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });
    const adminWebsite = await createWebsite(admin);

    try {
      const summaryPath = (websiteId: string, goalId: string) =>
        `/api/websites/${websiteId}/goals/${goalId}/summary`;
      const createGoal = async (websiteId: string) => {
        const response = await admin.post(`/api/websites/${websiteId}/goals`, {
          name: uniqueName('goal'),
          parameters: { type: 'path', value: '/' },
        });
        const { id } = assertStatus(response, 200, 'create goal').body;

        return { id: id as string, path: summaryPath(websiteId, id) };
      };

      const owned = await createGoal(ownedWebsite.id);
      const shared = await createGoal(teamWebsite.id);
      const adminOwned = await createGoal(adminWebsite.id);
      // The query is validated before the permission check.
      const query = { params: dateRange(seed) };

      const hostileOwned = await viewer.get(owned.path, query);
      const hostileTeam = await viewer.get(shared.path, query);
      // Another website's goal is not reachable through a website the caller owns.
      const swapped = await user.get(summaryPath(ownedWebsite.id, adminOwned.id), query);
      const owner = await user.get(owned.path, query);
      const collaborator = await user.get(shared.path, query);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(swapped.status).toBe(404);
      expect(owner.status).toBe(200);
      expect(owner.body).toEqual({ completions: 0, median: null });
      expect(collaborator.status).toBe(200);
      expect(collaborator.body).toEqual({ completions: 0, median: null });
    } finally {
      for (const { id } of [ownedWebsite, teamWebsite, adminWebsite]) {
        await deleteWebsite(admin, id);
      }
    }
  });

  test('GET /api/websites/{websiteId}/goals/{goalId}/stats denies an attacker who owns the swapped-in parent website', async ({
    admin,
    api,
    user,
    seed,
  }) => {
    const attackerUser = await createUser(admin);
    let attackerWebsiteId = '';
    let ownerWebsiteId = '';

    try {
      const attacker = api.bearer(
        await login(api, { username: attackerUser.username, password: attackerUser.password }),
      );

      attackerWebsiteId = (await createWebsite(attacker)).id;
      ownerWebsiteId = (await createWebsite(user)).id;
      // The query is validated before the permission check.
      const query = { params: dateRange(seed) };

      // The attacker really controls its own parent: it can create and read a goal stats there.
      const ownGoal = await attacker.post(`/api/websites/${attackerWebsiteId}/goals`, {
        name: uniqueName('goal'),
        parameters: { type: 'path', value: '/' },
      });
      const { id: ownGoalId } = assertStatus(ownGoal, 200, 'create attacker goal').body;
      const ownRead = await attacker.get(
        `/api/websites/${attackerWebsiteId}/goals/${ownGoalId}/stats`,
        query,
      );

      expect(ownRead.status).toBe(200);

      const created = await user.post(`/api/websites/${ownerWebsiteId}/goals`, {
        name: uniqueName('goal'),
        parameters: { type: 'path', value: '/' },
      });
      const { id: goalId, name } = assertStatus(created, 200, 'create goal').body;
      const ownerPath = `/api/websites/${ownerWebsiteId}/goals/${goalId}`;
      const owned = await user.get(`${ownerPath}/stats`, query);

      expect(owned.status).toBe(200);

      const swapped = await attacker.get(
        `/api/websites/${attackerWebsiteId}/goals/${goalId}/stats`,
        query,
      );

      expect([401, 404]).toContain(swapped.status);
      expect(swapped.text).not.toContain(name);
      expect(swapped.text).not.toContain(ownerWebsiteId);

      // The owner's goal is readable and unchanged after the denied read.
      const after = await user.get(ownerPath);

      expect(after.status).toBe(200);
      expect(after.body).toMatchObject({
        id: goalId,
        websiteId: ownerWebsiteId,
        name,
        parameters: { type: 'path', value: '/' },
      });
    } finally {
      for (const id of [attackerWebsiteId, ownerWebsiteId]) {
        if (id) {
          await deleteWebsite(admin, id);
        }
      }

      await deleteUser(admin, attackerUser.id);
    }
  });

  test('GET /api/websites/{websiteId}/goals/{goalId}/stats is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` is a team member; admin would bypass the permission check. Deleting the throwaway
    // websites also removes the goals created on them.
    const ownedWebsite = await createWebsite(user);
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });
    const adminWebsite = await createWebsite(admin);

    try {
      const statsPath = (websiteId: string, goalId: string) =>
        `/api/websites/${websiteId}/goals/${goalId}/stats`;
      const createGoal = async (websiteId: string) => {
        const response = await admin.post(`/api/websites/${websiteId}/goals`, {
          name: uniqueName('goal'),
          parameters: { type: 'path', value: '/' },
        });
        const { id } = assertStatus(response, 200, 'create goal').body;

        return { id: id as string, path: statsPath(websiteId, id) };
      };

      const owned = await createGoal(ownedWebsite.id);
      const shared = await createGoal(teamWebsite.id);
      const adminOwned = await createGoal(adminWebsite.id);
      // The query is validated before the permission check.
      const query = { params: dateRange(seed) };

      const hostileOwned = await viewer.get(owned.path, query);
      const hostileTeam = await viewer.get(shared.path, query);
      // Another website's goal is not reachable through a website the caller owns.
      const swapped = await user.get(statsPath(ownedWebsite.id, adminOwned.id), query);
      const owner = await user.get(owned.path, query);
      const collaborator = await user.get(shared.path, query);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(swapped.status).toBe(404);
      expect(owner.status).toBe(200);
      expect(owner.body).toEqual({ num: 0, total: 0 });
      expect(collaborator.status).toBe(200);
      expect(collaborator.body).toEqual({ num: 0, total: 0 });
    } finally {
      for (const { id } of [ownedWebsite, teamWebsite, adminWebsite]) {
        await deleteWebsite(admin, id);
      }
    }
  });

  test('GET /api/websites/{websiteId}/goals/{goalId}/stats denies a user removed from the team and keeps the goal', async ({
    admin,
    api,
    seed,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;
      const goalRes = await admin.post(`/api/websites/${sharedId}/goals`, {
        name: uniqueName('ex-member'),
        parameters: { type: 'path', value: '/' },
      });
      const goalId = assertStatus(goalRes, 200, 'create goal').body.id;
      const goalPath = `/api/websites/${sharedId}/goals/${goalId}`;
      const path = `${goalPath}/stats`;
      const query = { params: dateRange(seed) };

      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can read the stats on the team website.
      const allowed = await member.get(path, query);
      expect(allowed.status).toBe(200);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(goalPath);
      const denied = await member.get(path, query);
      // A write with the stale login is denied too, so the goal can only be unchanged by denial.
      const deniedWrite = await member.post(goalPath, {
        name: uniqueName('ex-member-renamed'),
        parameters: { type: 'path', value: '/changed' },
      });
      const after = await admin.get(goalPath);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(deniedWrite.status).toBe(401);
      // The goal is unchanged after the denied write.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('GET /api/websites/{websiteId}/funnels is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` owns website2 and is a team member; admin would bypass the permission check.
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const owner = await user.get(`/api/websites/${seed.website2.id}/funnels`);
      const collaborator = await user.get(`/api/websites/${teamWebsite.id}/funnels`);
      const hostileOwned = await viewer.get(`/api/websites/${seed.website2.id}/funnels`);
      const hostileTeam = await viewer.get(`/api/websites/${teamWebsite.id}/funnels`);

      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
    } finally {
      await deleteWebsite(admin, teamWebsite.id);
    }
  });

  test('GET /api/websites/{websiteId}/funnels denies a user removed from the team and keeps the website', async ({
    admin,
    api,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;

      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can list the team website's funnels.
      const allowed = await member.get(`/api/websites/${sharedId}/funnels`);
      expect(allowed.status).toBe(200);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(`/api/websites/${sharedId}`);

      const denied = await member.get(`/api/websites/${sharedId}/funnels`);
      const deniedWrite = await member.post(`/api/websites/${sharedId}`, {
        name: uniqueName('ex-member'),
      });
      const after = await admin.get(`/api/websites/${sharedId}`);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(deniedWrite.status).toBe(401);
      // The website is unchanged.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('GET /api/websites/{websiteId}/funnels/stats is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` owns website2 and is a team member; admin would bypass the permission check.
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const statsPath = (websiteId: string) => `/api/websites/${websiteId}/funnels/stats`;
      const steps = [
        { type: 'path', value: '/' },
        { type: 'path', value: '/pricing' },
      ];
      // The query is validated before the permission check.
      const query = { params: dateRange(seed, { window: 60, steps: JSON.stringify(steps) }) };

      const hostileOwned = await viewer.get(statsPath(seed.website2.id), query);
      const hostileTeam = await viewer.get(statsPath(teamWebsite.id), query);
      const owner = await user.get(statsPath(seed.website2.id), query);
      const collaborator = await user.get(statsPath(teamWebsite.id), query);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(owner.status).toBe(200);
      expect(owner.body).toMatchObject(steps);
      expect(collaborator.status).toBe(200);
      expect(collaborator.body).toMatchObject(steps);
    } finally {
      await deleteWebsite(admin, teamWebsite.id);
    }
  });

  test('GET /api/websites/{websiteId}/funnels/stats denies a user removed from the team and keeps the website', async ({
    admin,
    api,
    seed,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;

      const steps = [
        { type: 'path', value: '/' },
        { type: 'path', value: '/pricing' },
      ];
      const path = `/api/websites/${sharedId}/funnels/stats`;
      // The query is validated before the permission check.
      const query = { params: dateRange(seed, { window: 60, steps: JSON.stringify(steps) }) };
      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can read the funnel stats on the team website.
      const allowed = await member.get(path, query);
      expect(allowed.status).toBe(200);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(`/api/websites/${sharedId}`);

      const denied = await member.get(path, query);
      // A write with the stale login is denied too, so the website can only be unchanged by denial.
      const deniedWrite = await member.post(`/api/websites/${sharedId}`, {
        name: uniqueName('ex-member'),
      });
      const after = await admin.get(`/api/websites/${sharedId}`);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(deniedWrite.status).toBe(401);
      // The website is unchanged.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('POST /api/websites/{websiteId}/funnels is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` is a team member; admin would bypass the permission check. Throwaway websites
    // keep the created funnels off the seeded ones (deleting a website deletes its reports).
    const ownedWebsite = await createWebsite(user);
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });
    const adminWebsite = await createWebsite(admin);
    const otherTeam = await createTeam(admin);
    const otherTeamWebsite = await createWebsite(admin, { teamId: otherTeam.id });

    try {
      const name = uniqueName('funnel');
      // The body is validated before the permission check, and a funnel needs two steps.
      const payload = {
        name,
        parameters: {
          window: 60,
          steps: [
            { type: 'path', value: '/' },
            { type: 'path', value: '/pricing' },
          ],
        },
      };
      const funnels = (websiteId: string) => `/api/websites/${websiteId}/funnels`;

      const hostileOwned = await viewer.post(funnels(ownedWebsite.id), payload);
      const hostileTeam = await viewer.post(funnels(teamWebsite.id), payload);
      // `viewer` is rejected for its view-only role alone, so these check ownership and membership.
      const nonOwner = await user.post(funnels(adminWebsite.id), payload);
      const nonMember = await user.post(funnels(otherTeamWebsite.id), payload);

      const owner = await user.post(funnels(ownedWebsite.id), payload);
      const collaborator = await user.post(funnels(teamWebsite.id), payload);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(nonOwner.status).toBe(401);
      expect(nonMember.status).toBe(401);
      expect(owner.status).toBe(200);
      expect(owner.body).toMatchObject({ name, websiteId: ownedWebsite.id });
      expect(collaborator.status).toBe(200);
      expect(collaborator.body).toMatchObject({ name, websiteId: teamWebsite.id });
    } finally {
      for (const { id } of [ownedWebsite, teamWebsite, adminWebsite, otherTeamWebsite]) {
        await deleteWebsite(admin, id);
      }
      await deleteTeam(admin, otherTeam.id);
    }
  });

  test('POST /api/websites/{websiteId}/funnels denies a user removed from the team and keeps the website', async ({
    admin,
    api,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;

      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // The body is validated before the permission check, and a funnel needs two steps.
      const payload = (name: string) => ({
        name,
        parameters: {
          window: 60,
          steps: [
            { type: 'path', value: '/' },
            { type: 'path', value: '/pricing' },
          ],
        },
      });
      const memberName = uniqueName('funnel');

      // While still a member the same login can create a funnel on the team website.
      const allowed = await member.post(`/api/websites/${sharedId}/funnels`, payload(memberName));
      expect(allowed.status).toBe(200);
      expect(allowed.body).toMatchObject({ name: memberName, websiteId: sharedId });

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const websiteBefore = await admin.get(`/api/websites/${sharedId}`);
      const funnelsBefore = await admin.get(`/api/websites/${sharedId}/funnels`);

      const deniedName = uniqueName('ex-member-funnel');
      const denied = await member.post(`/api/websites/${sharedId}/funnels`, payload(deniedName));

      const websiteAfter = await admin.get(`/api/websites/${sharedId}`);
      const funnelsAfter = await admin.get(`/api/websites/${sharedId}/funnels`);

      expect(websiteBefore.status).toBe(200);
      expect(funnelsBefore.status).toBe(200);
      expect(denied.status).toBe(401);
      // The website is unchanged and no funnel was created by the denied write.
      expect(websiteAfter.status).toBe(200);
      expect(websiteAfter.body).toEqual(websiteBefore.body);
      expect(funnelsAfter.status).toBe(200);
      expect(funnelsAfter.body).toEqual(funnelsBefore.body);
      expect(JSON.stringify(funnelsAfter.body)).not.toContain(deniedName);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('DELETE /api/websites/{websiteId}/funnels/{funnelId} is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` is a team member; admin would bypass the permission check. Deleting the throwaway
    // websites also removes any funnels left on them.
    const ownedWebsite = await createWebsite(user);
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });
    const adminWebsite = await createWebsite(admin);
    const otherTeam = await createTeam(admin);
    const otherTeamWebsite = await createWebsite(admin, { teamId: otherTeam.id });

    try {
      const funnelPath = (websiteId: string, funnelId: string) =>
        `/api/websites/${websiteId}/funnels/${funnelId}`;
      const createFunnel = async (websiteId: string) => {
        const response = await admin.post(`/api/websites/${websiteId}/funnels`, {
          name: uniqueName('funnel'),
          parameters: {
            window: 60,
            steps: [
              { type: 'path', value: '/' },
              { type: 'path', value: '/pricing' },
            ],
          },
        });
        const { id } = assertStatus(response, 200, 'create funnel').body;

        return { id: id as string, path: funnelPath(websiteId, id) };
      };

      const owned = await createFunnel(ownedWebsite.id);
      const shared = await createFunnel(teamWebsite.id);
      const adminOwned = await createFunnel(adminWebsite.id);
      const otherTeamOwned = await createFunnel(otherTeamWebsite.id);

      const hostileOwned = await viewer.del(owned.path);
      const hostileTeam = await viewer.del(shared.path);
      // `viewer` is rejected for its view-only role alone, so these check ownership and membership.
      const nonOwner = await user.del(adminOwned.path);
      const nonMember = await user.del(otherTeamOwned.path);
      // Another website's funnel is not reachable through a website the caller owns.
      const swapped = await user.del(funnelPath(ownedWebsite.id, adminOwned.id));

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(nonOwner.status).toBe(401);
      expect(nonMember.status).toBe(401);
      expect(swapped.status).toBe(404);

      for (const funnel of [owned, shared, adminOwned, otherTeamOwned]) {
        expect((await admin.get(funnel.path)).status).toBe(200);
      }

      const owner = await user.del(owned.path);
      const collaborator = await user.del(shared.path);

      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
      expect((await admin.get(owned.path)).status).toBe(404);
      expect((await admin.get(shared.path)).status).toBe(404);
    } finally {
      for (const { id } of [ownedWebsite, teamWebsite, adminWebsite, otherTeamWebsite]) {
        await deleteWebsite(admin, id);
      }
      await deleteTeam(admin, otherTeam.id);
    }
  });

  test('DELETE /api/websites/{websiteId}/funnels/{funnelId} denies a user removed from the team and keeps the funnel', async ({
    admin,
    api,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;

      const funnel = await admin.post(`/api/websites/${sharedId}/funnels`, {
        name: uniqueName('ex-member-funnel'),
        parameters: {
          window: 60,
          steps: [
            { type: 'path', value: '/' },
            { type: 'path', value: '/pricing' },
          ],
        },
      });
      expect(funnel.status).toBe(200);

      const path = `/api/websites/${sharedId}/funnels/${funnel.body.id}`;
      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can read the funnel on the team website.
      const allowed = await member.get(path);
      expect(allowed.status).toBe(200);
      expect(allowed.body).toMatchObject({ id: funnel.body.id, websiteId: sharedId });

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(path);
      const denied = await member.del(path);
      const after = await admin.get(path);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      // The funnel is unchanged by the denied delete.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('GET /api/websites/{websiteId}/funnels/{funnelId} denies a user removed from the team and keeps the funnel', async ({
    admin,
    api,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;

      const funnel = await admin.post(`/api/websites/${sharedId}/funnels`, {
        name: uniqueName('ex-member-funnel'),
        parameters: {
          window: 60,
          steps: [
            { type: 'path', value: '/' },
            { type: 'path', value: '/pricing' },
          ],
        },
      });
      expect(funnel.status).toBe(200);

      const path = `/api/websites/${sharedId}/funnels/${funnel.body.id}`;
      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can read the funnel on the team website.
      const allowed = await member.get(path);
      expect(allowed.status).toBe(200);
      expect(allowed.body).toMatchObject({ id: funnel.body.id, websiteId: sharedId });

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(path);
      const denied = await member.get(path);
      // A write with the stale login is denied too, so the funnel can only be unchanged by denial.
      const deniedWrite = await member.post(path, {
        name: uniqueName('ex-member-renamed'),
        parameters: {
          window: 60,
          steps: [
            { type: 'path', value: '/' },
            { type: 'path', value: '/pricing' },
          ],
        },
      });
      const after = await admin.get(path);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(deniedWrite.status).toBe(401);
      // The funnel is unchanged after the denied write.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('POST /api/websites/{websiteId}/funnels/{funnelId} denies a user removed from the team and keeps the funnel', async ({
    admin,
    api,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;

      const definition = (name: string, window: number) => ({
        name,
        parameters: {
          window,
          steps: [
            { type: 'path', value: '/' },
            { type: 'path', value: '/pricing' },
          ],
        },
      });

      const funnel = await admin.post(
        `/api/websites/${sharedId}/funnels`,
        definition(uniqueName('ex-member-funnel'), 60),
      );
      expect(funnel.status).toBe(200);

      const path = `/api/websites/${sharedId}/funnels/${funnel.body.id}`;
      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can update the funnel on the team website.
      const memberName = uniqueName('ex-member-updated');
      const allowed = await member.post(path, definition(memberName, 45));
      expect(allowed.status).toBe(200);
      expect(allowed.body).toMatchObject({
        id: funnel.body.id,
        name: memberName,
        parameters: { window: 45 },
      });

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(path);
      const denied = await member.post(path, definition(uniqueName('ex-member-renamed'), 15));
      const after = await admin.get(path);

      expect(before.status).toBe(200);
      expect(before.body).toMatchObject({ name: memberName, parameters: { window: 45 } });
      expect(denied.status).toBe(401);
      // The funnel is unchanged by the denied write.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('GET /api/websites/{websiteId}/funnels/{funnelId} is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` is a team member; admin would bypass the permission check. Deleting the throwaway
    // websites also removes the funnels created on them.
    const ownedWebsite = await createWebsite(user);
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });
    const adminWebsite = await createWebsite(admin);

    try {
      const funnelPath = (websiteId: string, funnelId: string) =>
        `/api/websites/${websiteId}/funnels/${funnelId}`;
      const createFunnel = async (websiteId: string) => {
        const response = await admin.post(`/api/websites/${websiteId}/funnels`, {
          name: uniqueName('funnel'),
          parameters: {
            window: 60,
            steps: [
              { type: 'path', value: '/' },
              { type: 'path', value: '/pricing' },
            ],
          },
        });
        const { id } = assertStatus(response, 200, 'create funnel').body;

        return { id: id as string, path: funnelPath(websiteId, id) };
      };

      const owned = await createFunnel(ownedWebsite.id);
      const shared = await createFunnel(teamWebsite.id);
      const adminOwned = await createFunnel(adminWebsite.id);

      const hostileOwned = await viewer.get(owned.path);
      const hostileTeam = await viewer.get(shared.path);
      // Another website's funnel is not reachable through a website the caller owns.
      const swapped = await user.get(funnelPath(ownedWebsite.id, adminOwned.id));
      const owner = await user.get(owned.path);
      const collaborator = await user.get(shared.path);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(swapped.status).toBe(404);
      expect(owner.status).toBe(200);
      expect(owner.body).toMatchObject({ id: owned.id, websiteId: ownedWebsite.id });
      expect(collaborator.status).toBe(200);
      expect(collaborator.body).toMatchObject({ id: shared.id, websiteId: teamWebsite.id });
    } finally {
      for (const { id } of [ownedWebsite, teamWebsite, adminWebsite]) {
        await deleteWebsite(admin, id);
      }
    }
  });

  test('GET /api/websites/{websiteId}/funnels/{funnelId} denies a hostile user swapping in another parent website', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // The viewer owns nothing, so its "own" parents are websites it has no access to. Deleting the
    // throwaway websites also removes the funnels created on them.
    let personalWebsiteId = '';
    let otherWebsiteId = '';

    try {
      personalWebsiteId = (await createWebsite(user)).id;
      otherWebsiteId = (await createWebsite(admin)).id;

      const created = await user.post(`/api/websites/${personalWebsiteId}/funnels`, {
        name: uniqueName('funnel'),
        parameters: {
          window: 60,
          steps: [
            { type: 'path', value: '/' },
            { type: 'path', value: '/pricing' },
          ],
        },
      });
      const { id: funnelId, name } = assertStatus(created, 200, 'create funnel').body;
      const ownedPath = `/api/websites/${personalWebsiteId}/funnels/${funnelId}`;

      for (const parentId of [seed.website.id, otherWebsiteId, UNKNOWN_UUID]) {
        const swapped = await viewer.get(`/api/websites/${parentId}/funnels/${funnelId}`);

        expect([401, 404]).toContain(swapped.status);
        expect(swapped.text).not.toContain(name);
      }

      // The owner's funnel is unchanged after the denied reads.
      const after = await user.get(ownedPath);

      expect(after.status).toBe(200);
      expect(after.body).toMatchObject({ id: funnelId, websiteId: personalWebsiteId, name });
    } finally {
      for (const id of [personalWebsiteId, otherWebsiteId]) {
        if (id) {
          await deleteWebsite(admin, id);
        }
      }
    }
  });

  test('GET /api/websites/{websiteId}/funnels/{funnelId} denies an attacker who owns the swapped-in parent website', async ({
    admin,
    api,
    user,
  }) => {
    const attackerUser = await createUser(admin);
    let attackerWebsiteId = '';
    let ownerWebsiteId = '';

    try {
      const attacker = api.bearer(
        await login(api, { username: attackerUser.username, password: attackerUser.password }),
      );

      attackerWebsiteId = (await createWebsite(attacker)).id;
      ownerWebsiteId = (await createWebsite(user)).id;

      // The attacker really controls its own parent: it can read the website it created.
      const ownParent = await attacker.get(`/api/websites/${attackerWebsiteId}`);

      expect(ownParent.status).toBe(200);

      const created = await user.post(`/api/websites/${ownerWebsiteId}/funnels`, {
        name: uniqueName('funnel'),
        parameters: {
          window: 60,
          steps: [
            { type: 'path', value: '/' },
            { type: 'path', value: '/pricing' },
          ],
        },
      });
      const { id: funnelId, name } = assertStatus(created, 200, 'create funnel').body;
      const ownerPath = `/api/websites/${ownerWebsiteId}/funnels/${funnelId}`;
      const owned = await user.get(ownerPath);

      expect(owned.status).toBe(200);

      const swapped = await attacker.get(`/api/websites/${attackerWebsiteId}/funnels/${funnelId}`);

      expect([401, 404]).toContain(swapped.status);
      expect(swapped.text).not.toContain(name);
      expect(swapped.text).not.toContain(ownerWebsiteId);

      // The owner's funnel is unchanged after the denied read.
      const after = await user.get(ownerPath);

      expect(after.status).toBe(200);
      expect(after.body).toEqual(owned.body);
      expect(after.body).toMatchObject({ id: funnelId, websiteId: ownerWebsiteId, name });
    } finally {
      for (const id of [attackerWebsiteId, ownerWebsiteId]) {
        if (id) {
          await deleteWebsite(admin, id);
        }
      }

      await deleteUser(admin, attackerUser.id);
    }
  });

  test('POST /api/websites/{websiteId}/funnels/{funnelId} is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` is a team member; admin would bypass the permission check. Deleting the throwaway
    // websites also removes the funnels created on them.
    const ownedWebsite = await createWebsite(user);
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });
    const adminWebsite = await createWebsite(admin);
    const otherTeam = await createTeam(admin);
    const otherTeamWebsite = await createWebsite(admin, { teamId: otherTeam.id });

    try {
      // The body is validated before the permission check, and a funnel needs two steps.
      const definition = (window: number) => ({
        name: uniqueName('funnel'),
        parameters: {
          window,
          steps: [
            { type: 'path', value: '/' },
            { type: 'path', value: '/pricing' },
          ],
        },
      });
      const funnelPath = (websiteId: string, funnelId: string) =>
        `/api/websites/${websiteId}/funnels/${funnelId}`;
      const createFunnel = async (websiteId: string) => {
        const created = definition(60);
        const response = await admin.post(`/api/websites/${websiteId}/funnels`, created);
        const { id } = assertStatus(response, 200, 'create funnel').body;

        return { id: id as string, name: created.name, path: funnelPath(websiteId, id) };
      };

      const owned = await createFunnel(ownedWebsite.id);
      const shared = await createFunnel(teamWebsite.id);
      const adminOwned = await createFunnel(adminWebsite.id);
      const otherTeamOwned = await createFunnel(otherTeamWebsite.id);
      const update = definition(30);

      const hostileOwned = await viewer.post(owned.path, update);
      const hostileTeam = await viewer.post(shared.path, update);
      // `viewer` is rejected for its view-only role alone, so these check ownership and membership.
      const nonOwner = await user.post(adminOwned.path, update);
      const nonMember = await user.post(otherTeamOwned.path, update);
      // Another website's funnel is not reachable through a website the caller owns.
      const swapped = await user.post(funnelPath(ownedWebsite.id, adminOwned.id), update);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(nonOwner.status).toBe(401);
      expect(nonMember.status).toBe(401);
      expect(swapped.status).toBe(404);

      for (const funnel of [owned, shared, adminOwned, otherTeamOwned]) {
        expect((await admin.get(funnel.path)).body).toMatchObject({
          name: funnel.name,
          parameters: { window: 60 },
        });
      }

      const owner = await user.post(owned.path, update);
      const collaborator = await user.post(shared.path, update);

      expect(owner.status).toBe(200);
      expect(owner.body).toMatchObject({
        id: owned.id,
        name: update.name,
        parameters: { window: 30 },
      });
      expect(collaborator.status).toBe(200);
      expect(collaborator.body).toMatchObject({
        id: shared.id,
        name: update.name,
        parameters: { window: 30 },
      });
    } finally {
      for (const { id } of [ownedWebsite, teamWebsite, adminWebsite, otherTeamWebsite]) {
        await deleteWebsite(admin, id);
      }
      await deleteTeam(admin, otherTeam.id);
    }
  });

  test('POST /api/websites/{websiteId}/funnels/{funnelId} denies a hostile user swapping in another parent website', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // The viewer owns nothing, so its "own" parents are websites it has no access to. Deleting the
    // throwaway websites also removes the funnels created on them.
    let personalWebsiteId = '';
    let otherWebsiteId = '';

    try {
      personalWebsiteId = (await createWebsite(user)).id;
      otherWebsiteId = (await createWebsite(admin)).id;

      const definition = (window: number) => ({
        name: uniqueName('funnel'),
        parameters: {
          window,
          steps: [
            { type: 'path', value: '/' },
            { type: 'path', value: '/pricing' },
          ],
        },
      });
      const created = await user.post(`/api/websites/${personalWebsiteId}/funnels`, definition(60));
      const { id: funnelId, name } = assertStatus(created, 200, 'create funnel').body;
      const ownedPath = `/api/websites/${personalWebsiteId}/funnels/${funnelId}`;
      const update = definition(30);

      for (const parentId of [seed.website.id, otherWebsiteId, UNKNOWN_UUID]) {
        const swapped = await viewer.post(`/api/websites/${parentId}/funnels/${funnelId}`, update);

        expect([401, 404]).toContain(swapped.status);
        expect(swapped.text).not.toContain(name);
      }

      // The owner's funnel is unchanged after the denied writes.
      const after = await user.get(ownedPath);

      expect(after.status).toBe(200);
      expect(after.body).toMatchObject({
        id: funnelId,
        websiteId: personalWebsiteId,
        name,
        parameters: { window: 60 },
      });
    } finally {
      for (const id of [personalWebsiteId, otherWebsiteId]) {
        if (id) {
          await deleteWebsite(admin, id);
        }
      }
    }
  });

  test('POST /api/websites/{websiteId}/funnels/{funnelId} denies an attacker who owns the swapped-in parent website', async ({
    admin,
    api,
    user,
  }) => {
    const attackerUser = await createUser(admin);
    let attackerWebsiteId = '';
    let ownerWebsiteId = '';

    try {
      const attacker = api.bearer(
        await login(api, { username: attackerUser.username, password: attackerUser.password }),
      );

      attackerWebsiteId = (await createWebsite(attacker)).id;
      ownerWebsiteId = (await createWebsite(user)).id;

      // The attacker really controls its own parent: it can read the website it created.
      const ownParent = await attacker.get(`/api/websites/${attackerWebsiteId}`);

      expect(ownParent.status).toBe(200);

      const definition = (window: number) => ({
        name: uniqueName('funnel'),
        parameters: {
          window,
          steps: [
            { type: 'path', value: '/' },
            { type: 'path', value: '/pricing' },
          ],
        },
      });
      const created = await user.post(`/api/websites/${ownerWebsiteId}/funnels`, definition(60));
      const { id: funnelId, name } = assertStatus(created, 200, 'create funnel').body;
      const ownerPath = `/api/websites/${ownerWebsiteId}/funnels/${funnelId}`;
      const owned = await user.get(ownerPath);

      expect(owned.status).toBe(200);

      // The attacker can write funnels on its own website, so only the swapped parent is at issue.
      const ownFunnel = await attacker.post(
        `/api/websites/${attackerWebsiteId}/funnels`,
        definition(60),
      );

      assertStatus(ownFunnel, 200, 'create attacker funnel');

      const swapped = await attacker.post(
        `/api/websites/${attackerWebsiteId}/funnels/${funnelId}`,
        definition(30),
      );

      expect([401, 404]).toContain(swapped.status);
      expect(swapped.text).not.toContain(name);
      expect(swapped.text).not.toContain(ownerWebsiteId);

      // The owner's funnel is unchanged after the denied write.
      const after = await user.get(ownerPath);

      expect(after.status).toBe(200);
      expect(after.body).toEqual(owned.body);
      expect(after.body).toMatchObject({
        id: funnelId,
        websiteId: ownerWebsiteId,
        name,
        parameters: { window: 60 },
      });
    } finally {
      for (const id of [attackerWebsiteId, ownerWebsiteId]) {
        if (id) {
          await deleteWebsite(admin, id);
        }
      }

      await deleteUser(admin, attackerUser.id);
    }
  });

  test('GET /api/websites/{websiteId}/funnels/{funnelId}/breakdown is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` is a team member; admin would bypass the permission check. Deleting the throwaway
    // websites also removes the funnels created on them.
    const ownedWebsite = await createWebsite(user);
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });
    const adminWebsite = await createWebsite(admin);

    try {
      const breakdownPath = (websiteId: string, funnelId: string) =>
        `/api/websites/${websiteId}/funnels/${funnelId}/breakdown`;
      const createFunnel = async (websiteId: string) => {
        const response = await admin.post(`/api/websites/${websiteId}/funnels`, {
          name: uniqueName('funnel'),
          parameters: {
            window: 60,
            steps: [
              { type: 'path', value: '/' },
              { type: 'path', value: '/pricing' },
            ],
          },
        });
        const { id } = assertStatus(response, 200, 'create funnel').body;

        return { id: id as string, path: breakdownPath(websiteId, id) };
      };

      const owned = await createFunnel(ownedWebsite.id);
      const shared = await createFunnel(teamWebsite.id);
      const adminOwned = await createFunnel(adminWebsite.id);
      // The query is validated before the permission check.
      const query = { params: dateRange(seed, { field: 'browser' }) };

      const hostileOwned = await viewer.get(owned.path, query);
      const hostileTeam = await viewer.get(shared.path, query);
      // Another website's funnel is not reachable through a website the caller owns.
      const swapped = await user.get(breakdownPath(ownedWebsite.id, adminOwned.id), query);
      const owner = await user.get(owned.path, query);
      const collaborator = await user.get(shared.path, query);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(swapped.status).toBe(404);
      expect(owner.status).toBe(200);
      expect(owner.body).toEqual([]);
      expect(collaborator.status).toBe(200);
      expect(collaborator.body).toEqual([]);
    } finally {
      for (const { id } of [ownedWebsite, teamWebsite, adminWebsite]) {
        await deleteWebsite(admin, id);
      }
    }
  });

  test('GET /api/websites/{websiteId}/funnels/{funnelId}/breakdown denies a user removed from the team and keeps the funnel', async ({
    admin,
    api,
    seed,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;

      const steps = [
        { type: 'path', value: '/' },
        { type: 'path', value: '/pricing' },
      ];
      const funnel = await admin.post(`/api/websites/${sharedId}/funnels`, {
        name: uniqueName('ex-member-funnel'),
        parameters: { window: 60, steps },
      });
      expect(funnel.status).toBe(200);

      const funnelPath = `/api/websites/${sharedId}/funnels/${funnel.body.id}`;
      const path = `${funnelPath}/breakdown`;
      const query = { params: dateRange(seed, { field: 'browser' }) };
      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can read the breakdown on the team website.
      const allowed = await member.get(path, query);
      expect(allowed.status).toBe(200);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(funnelPath);
      const denied = await member.get(path, query);
      // A write with the stale login is denied too, so the funnel can only be unchanged by denial.
      const deniedWrite = await member.post(funnelPath, {
        name: uniqueName('ex-member-renamed'),
        parameters: { window: 60, steps },
      });
      const after = await admin.get(funnelPath);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(deniedWrite.status).toBe(401);
      // The funnel is unchanged after the denied write.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('GET /api/websites/{websiteId}/funnels/{funnelId}/breakdown denies a hostile user swapping in another parent website', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // The viewer owns nothing, so its "own" parents are websites it has no access to. Deleting the
    // throwaway websites also removes the funnels created on them.
    let personalWebsiteId = '';
    let otherWebsiteId = '';

    try {
      personalWebsiteId = (await createWebsite(user)).id;
      otherWebsiteId = (await createWebsite(admin)).id;

      const created = await user.post(`/api/websites/${personalWebsiteId}/funnels`, {
        name: uniqueName('funnel'),
        parameters: {
          window: 60,
          steps: [
            { type: 'path', value: '/' },
            { type: 'path', value: '/pricing' },
          ],
        },
      });
      const { id: funnelId, name } = assertStatus(created, 200, 'create funnel').body;
      const ownedPath = `/api/websites/${personalWebsiteId}/funnels/${funnelId}`;
      // The query is validated before the permission check.
      const query = { params: dateRange(seed, { field: 'browser' }) };

      for (const parentId of [seed.website.id, otherWebsiteId, UNKNOWN_UUID]) {
        const swapped = await viewer.get(
          `/api/websites/${parentId}/funnels/${funnelId}/breakdown`,
          query,
        );

        expect([401, 404]).toContain(swapped.status);
        expect(swapped.text).not.toContain(name);
      }

      // The owner's funnel is unchanged after the denied reads.
      const after = await user.get(ownedPath);

      expect(after.status).toBe(200);
      expect(after.body).toMatchObject({
        id: funnelId,
        websiteId: personalWebsiteId,
        name,
        parameters: { window: 60 },
      });
    } finally {
      for (const id of [personalWebsiteId, otherWebsiteId]) {
        if (id) {
          await deleteWebsite(admin, id);
        }
      }
    }
  });

  test('GET /api/websites/{websiteId}/funnels/{funnelId}/breakdown denies an attacker who owns the swapped-in parent website', async ({
    admin,
    api,
    user,
    seed,
  }) => {
    const attackerUser = await createUser(admin);
    let attackerWebsiteId = '';
    let ownerWebsiteId = '';

    try {
      const attacker = api.bearer(
        await login(api, { username: attackerUser.username, password: attackerUser.password }),
      );

      attackerWebsiteId = (await createWebsite(attacker)).id;
      ownerWebsiteId = (await createWebsite(user)).id;

      // The attacker really controls its own parent: it can read the website it created.
      const ownParent = await attacker.get(`/api/websites/${attackerWebsiteId}`);

      expect(ownParent.status).toBe(200);

      const created = await user.post(`/api/websites/${ownerWebsiteId}/funnels`, {
        name: uniqueName('funnel'),
        parameters: {
          window: 60,
          steps: [
            { type: 'path', value: '/' },
            { type: 'path', value: '/pricing' },
          ],
        },
      });
      const { id: funnelId, name } = assertStatus(created, 200, 'create funnel').body;
      const ownerPath = `/api/websites/${ownerWebsiteId}/funnels/${funnelId}`;
      const owned = await user.get(ownerPath);

      expect(owned.status).toBe(200);

      // The query is validated before the permission check.
      const query = { params: dateRange(seed, { field: 'browser' }) };
      const swapped = await attacker.get(
        `/api/websites/${attackerWebsiteId}/funnels/${funnelId}/breakdown`,
        query,
      );

      expect([401, 404]).toContain(swapped.status);
      expect(swapped.text).not.toContain(name);
      expect(swapped.text).not.toContain(ownerWebsiteId);

      // The owner's funnel is unchanged after the denied read.
      const after = await user.get(ownerPath);

      expect(after.status).toBe(200);
      expect(after.body).toEqual(owned.body);
      expect(after.body).toMatchObject({ id: funnelId, websiteId: ownerWebsiteId, name });
    } finally {
      for (const id of [attackerWebsiteId, ownerWebsiteId]) {
        if (id) {
          await deleteWebsite(admin, id);
        }
      }

      await deleteUser(admin, attackerUser.id);
    }
  });

  test('GET /api/websites/{websiteId}/funnels/{funnelId}/chart is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` is a team member; admin would bypass the permission check. Deleting the throwaway
    // websites also removes the funnels created on them.
    const ownedWebsite = await createWebsite(user);
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });
    const adminWebsite = await createWebsite(admin);

    try {
      const chartPath = (websiteId: string, funnelId: string) =>
        `/api/websites/${websiteId}/funnels/${funnelId}/chart`;
      const createFunnel = async (websiteId: string) => {
        const response = await admin.post(`/api/websites/${websiteId}/funnels`, {
          name: uniqueName('funnel'),
          parameters: {
            window: 60,
            steps: [
              { type: 'path', value: '/' },
              { type: 'path', value: '/pricing' },
            ],
          },
        });
        const { id } = assertStatus(response, 200, 'create funnel').body;

        return { id: id as string, path: chartPath(websiteId, id) };
      };

      const owned = await createFunnel(ownedWebsite.id);
      const shared = await createFunnel(teamWebsite.id);
      const adminOwned = await createFunnel(adminWebsite.id);
      // The query is validated before the permission check.
      const query = { params: dateRange(seed) };

      const hostileOwned = await viewer.get(owned.path, query);
      const hostileTeam = await viewer.get(shared.path, query);
      // Another website's funnel is not reachable through a website the caller owns.
      const swapped = await user.get(chartPath(ownedWebsite.id, adminOwned.id), query);
      const owner = await user.get(owned.path, query);
      const collaborator = await user.get(shared.path, query);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(swapped.status).toBe(404);
      expect(owner.status).toBe(200);
      expect(owner.body).toEqual([]);
      expect(collaborator.status).toBe(200);
      expect(collaborator.body).toEqual([]);
    } finally {
      for (const { id } of [ownedWebsite, teamWebsite, adminWebsite]) {
        await deleteWebsite(admin, id);
      }
    }
  });

  test('GET /api/websites/{websiteId}/funnels/{funnelId}/chart denies a user removed from the team and keeps the funnel', async ({
    admin,
    api,
    seed,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;

      const steps = [
        { type: 'path', value: '/' },
        { type: 'path', value: '/pricing' },
      ];
      const funnel = await admin.post(`/api/websites/${sharedId}/funnels`, {
        name: uniqueName('ex-member-funnel'),
        parameters: { window: 60, steps },
      });
      expect(funnel.status).toBe(200);

      const funnelPath = `/api/websites/${sharedId}/funnels/${funnel.body.id}`;
      const path = `${funnelPath}/chart`;
      const query = { params: dateRange(seed) };
      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can read the chart on the team website.
      const allowed = await member.get(path, query);
      expect(allowed.status).toBe(200);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(funnelPath);
      const denied = await member.get(path, query);
      // A write with the stale login is denied too, so the funnel can only be unchanged by denial.
      const deniedWrite = await member.post(funnelPath, {
        name: uniqueName('ex-member-renamed'),
        parameters: { window: 60, steps },
      });
      const after = await admin.get(funnelPath);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(deniedWrite.status).toBe(401);
      // The funnel is unchanged after the denied write.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('GET /api/websites/{websiteId}/funnels/{funnelId}/chart denies a hostile user swapping in another parent website', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // The viewer owns nothing, so its "own" parents are websites it has no access to. Deleting the
    // throwaway websites also removes the funnels created on them.
    let personalWebsiteId = '';
    let otherWebsiteId = '';

    try {
      personalWebsiteId = (await createWebsite(user)).id;
      otherWebsiteId = (await createWebsite(admin)).id;

      const created = await user.post(`/api/websites/${personalWebsiteId}/funnels`, {
        name: uniqueName('funnel'),
        parameters: {
          window: 60,
          steps: [
            { type: 'path', value: '/' },
            { type: 'path', value: '/pricing' },
          ],
        },
      });
      const { id: funnelId, name } = assertStatus(created, 200, 'create funnel').body;
      const ownedPath = `/api/websites/${personalWebsiteId}/funnels/${funnelId}`;
      // The query is validated before the permission check.
      const query = { params: dateRange(seed) };

      for (const parentId of [seed.website.id, otherWebsiteId, UNKNOWN_UUID]) {
        const swapped = await viewer.get(
          `/api/websites/${parentId}/funnels/${funnelId}/chart`,
          query,
        );

        expect([401, 404]).toContain(swapped.status);
        expect(swapped.text).not.toContain(name);
      }

      // The owner's funnel is unchanged after the denied reads.
      const after = await user.get(ownedPath);

      expect(after.status).toBe(200);
      expect(after.body).toMatchObject({
        id: funnelId,
        websiteId: personalWebsiteId,
        name,
        parameters: { window: 60 },
      });
    } finally {
      for (const id of [personalWebsiteId, otherWebsiteId]) {
        if (id) {
          await deleteWebsite(admin, id);
        }
      }
    }
  });

  test('GET /api/websites/{websiteId}/funnels/{funnelId}/chart denies an attacker who owns the swapped-in parent website', async ({
    admin,
    api,
    user,
    seed,
  }) => {
    const attackerUser = await createUser(admin);
    let attackerWebsiteId = '';
    let ownerWebsiteId = '';

    try {
      const attacker = api.bearer(
        await login(api, { username: attackerUser.username, password: attackerUser.password }),
      );

      attackerWebsiteId = (await createWebsite(attacker)).id;
      ownerWebsiteId = (await createWebsite(user)).id;

      // The attacker really controls its own parent: it can read the website it created.
      const ownParent = await attacker.get(`/api/websites/${attackerWebsiteId}`);

      expect(ownParent.status).toBe(200);

      const created = await user.post(`/api/websites/${ownerWebsiteId}/funnels`, {
        name: uniqueName('funnel'),
        parameters: {
          window: 60,
          steps: [
            { type: 'path', value: '/' },
            { type: 'path', value: '/pricing' },
          ],
        },
      });
      const { id: funnelId, name } = assertStatus(created, 200, 'create funnel').body;
      const ownerPath = `/api/websites/${ownerWebsiteId}/funnels/${funnelId}`;
      const owned = await user.get(ownerPath);

      expect(owned.status).toBe(200);

      // The query is validated before the permission check.
      const query = { params: dateRange(seed) };
      const swapped = await attacker.get(
        `/api/websites/${attackerWebsiteId}/funnels/${funnelId}/chart`,
        query,
      );

      expect([401, 404]).toContain(swapped.status);
      expect(swapped.text).not.toContain(name);
      expect(swapped.text).not.toContain(ownerWebsiteId);

      // The owner's funnel is unchanged after the denied read.
      const after = await user.get(ownerPath);

      expect(after.status).toBe(200);
      expect(after.body).toEqual(owned.body);
      expect(after.body).toMatchObject({ id: funnelId, websiteId: ownerWebsiteId, name });
    } finally {
      for (const id of [attackerWebsiteId, ownerWebsiteId]) {
        if (id) {
          await deleteWebsite(admin, id);
        }
      }

      await deleteUser(admin, attackerUser.id);
    }
  });

  test('GET /api/websites/{websiteId}/funnels/{funnelId}/stats is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` is a team member; admin would bypass the permission check. Deleting the throwaway
    // websites also removes the funnels created on them.
    const ownedWebsite = await createWebsite(user);
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });
    const adminWebsite = await createWebsite(admin);

    try {
      const statsPath = (websiteId: string, funnelId: string) =>
        `/api/websites/${websiteId}/funnels/${funnelId}/stats`;
      const createFunnel = async (websiteId: string) => {
        const response = await admin.post(`/api/websites/${websiteId}/funnels`, {
          name: uniqueName('funnel'),
          parameters: {
            window: 60,
            steps: [
              { type: 'path', value: '/' },
              { type: 'path', value: '/pricing' },
            ],
          },
        });
        const { id } = assertStatus(response, 200, 'create funnel').body;

        return { id: id as string, path: statsPath(websiteId, id) };
      };

      const owned = await createFunnel(ownedWebsite.id);
      const shared = await createFunnel(teamWebsite.id);
      const adminOwned = await createFunnel(adminWebsite.id);
      // The query is validated before the permission check.
      const query = { params: dateRange(seed) };
      // The throwaway websites have no traffic, so every step is empty.
      const emptySteps = [
        { type: 'path', value: '/', visitors: 0 },
        { type: 'path', value: '/pricing', visitors: 0 },
      ];

      const hostileOwned = await viewer.get(owned.path, query);
      const hostileTeam = await viewer.get(shared.path, query);
      // Another website's funnel is not reachable through a website the caller owns.
      const swapped = await user.get(statsPath(ownedWebsite.id, adminOwned.id), query);
      const owner = await user.get(owned.path, query);
      const collaborator = await user.get(shared.path, query);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(swapped.status).toBe(404);
      expect(owner.status).toBe(200);
      expect(owner.body).toMatchObject(emptySteps);
      expect(collaborator.status).toBe(200);
      expect(collaborator.body).toMatchObject(emptySteps);
    } finally {
      for (const { id } of [ownedWebsite, teamWebsite, adminWebsite]) {
        await deleteWebsite(admin, id);
      }
    }
  });

  test('GET /api/websites/{websiteId}/funnels/{funnelId}/stats denies a user removed from the team and keeps the funnel', async ({
    admin,
    api,
    seed,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;

      const steps = [
        { type: 'path', value: '/' },
        { type: 'path', value: '/pricing' },
      ];
      const funnel = await admin.post(`/api/websites/${sharedId}/funnels`, {
        name: uniqueName('ex-member-funnel'),
        parameters: { window: 60, steps },
      });
      expect(funnel.status).toBe(200);

      const funnelPath = `/api/websites/${sharedId}/funnels/${funnel.body.id}`;
      const path = `${funnelPath}/stats`;
      const query = { params: dateRange(seed) };
      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can read the stats on the team website.
      const allowed = await member.get(path, query);
      expect(allowed.status).toBe(200);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(funnelPath);
      const denied = await member.get(path, query);
      // A write with the stale login is denied too, so the funnel can only be unchanged by denial.
      const deniedWrite = await member.post(funnelPath, {
        name: uniqueName('ex-member-renamed'),
        parameters: { window: 60, steps },
      });
      const after = await admin.get(funnelPath);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(deniedWrite.status).toBe(401);
      // The funnel is unchanged after the denied write.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('GET /api/websites/{websiteId}/funnels/{funnelId}/stats denies a hostile user swapping in another parent website', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // The viewer owns nothing, so its "own" parents are websites it has no access to. Deleting the
    // throwaway websites also removes the funnels created on them.
    let personalWebsiteId = '';
    let otherWebsiteId = '';

    try {
      personalWebsiteId = (await createWebsite(user)).id;
      otherWebsiteId = (await createWebsite(admin)).id;

      const created = await user.post(`/api/websites/${personalWebsiteId}/funnels`, {
        name: uniqueName('funnel'),
        parameters: {
          window: 60,
          steps: [
            { type: 'path', value: '/' },
            { type: 'path', value: '/pricing' },
          ],
        },
      });
      const { id: funnelId, name } = assertStatus(created, 200, 'create funnel').body;
      const ownedPath = `/api/websites/${personalWebsiteId}/funnels/${funnelId}`;
      // The query is validated before the permission check.
      const query = { params: dateRange(seed) };

      for (const parentId of [seed.website.id, otherWebsiteId, UNKNOWN_UUID]) {
        const swapped = await viewer.get(
          `/api/websites/${parentId}/funnels/${funnelId}/stats`,
          query,
        );

        expect([401, 404]).toContain(swapped.status);
        expect(swapped.text).not.toContain('/pricing');
      }

      // The owner's funnel is unchanged after the denied reads.
      const after = await user.get(ownedPath);

      expect(after.status).toBe(200);
      expect(after.body).toMatchObject({
        id: funnelId,
        websiteId: personalWebsiteId,
        name,
        parameters: { window: 60 },
      });
    } finally {
      for (const id of [personalWebsiteId, otherWebsiteId]) {
        if (id) {
          await deleteWebsite(admin, id);
        }
      }
    }
  });

  test('GET /api/websites/{websiteId}/funnels/{funnelId}/stats denies an attacker who owns the swapped-in parent website', async ({
    admin,
    user,
    api,
    seed,
  }) => {
    // Deleting the throwaway websites also removes the funnels created on them.
    const attackerUser = await createUser(admin);
    let ownerWebsiteId = '';
    let attackerWebsiteId = '';

    try {
      const attacker = api.bearer(
        await login(api, { username: attackerUser.username, password: attackerUser.password }),
      );

      ownerWebsiteId = (await createWebsite(user)).id;
      attackerWebsiteId = (await createWebsite(attacker)).id;

      const payload = () => ({
        name: uniqueName('funnel'),
        parameters: {
          window: 60,
          steps: [
            { type: 'path', value: '/' },
            { type: 'path', value: '/pricing' },
          ],
        },
      });
      // The query is validated before the permission check.
      const query = { params: dateRange(seed) };

      // The attacker really controls its own parent: it can create and read stats for a funnel there.
      const own = await attacker.post(`/api/websites/${attackerWebsiteId}/funnels`, payload());
      const attackerFunnelId = assertStatus(own, 200, 'create attacker funnel').body.id;
      const attackerStats = await attacker.get(
        `/api/websites/${attackerWebsiteId}/funnels/${attackerFunnelId}/stats`,
        query,
      );

      expect(attackerStats.status).toBe(200);

      const created = await user.post(`/api/websites/${ownerWebsiteId}/funnels`, payload());
      const { id: ownerFunnelId, name } = assertStatus(created, 200, 'create owner funnel').body;
      const ownerPath = `/api/websites/${ownerWebsiteId}/funnels/${ownerFunnelId}`;

      const swapped = await attacker.get(
        `/api/websites/${attackerWebsiteId}/funnels/${ownerFunnelId}/stats`,
        query,
      );

      expect([401, 404]).toContain(swapped.status);
      expect(swapped.text).not.toContain('/pricing');
      expect(swapped.text).not.toContain(ownerFunnelId);

      // The owner's funnel is unchanged after the denied read.
      const after = await user.get(ownerPath);

      expect(after.status).toBe(200);
      expect(after.body).toMatchObject({
        id: ownerFunnelId,
        websiteId: ownerWebsiteId,
        name,
        parameters: { window: 60 },
      });
    } finally {
      for (const id of [ownerWebsiteId, attackerWebsiteId]) {
        if (id) {
          await deleteWebsite(admin, id);
        }
      }

      await deleteUser(admin, attackerUser.id);
    }
  });

  test('GET /api/websites/{websiteId}/funnels/{funnelId}/times is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` is a team member; admin would bypass the permission check. Deleting the throwaway
    // websites also removes the funnels created on them.
    const ownedWebsite = await createWebsite(user);
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });
    const adminWebsite = await createWebsite(admin);

    try {
      const timesPath = (websiteId: string, funnelId: string) =>
        `/api/websites/${websiteId}/funnels/${funnelId}/times`;
      const createFunnel = async (websiteId: string) => {
        const response = await admin.post(`/api/websites/${websiteId}/funnels`, {
          name: uniqueName('funnel'),
          parameters: {
            window: 60,
            steps: [
              { type: 'path', value: '/' },
              { type: 'path', value: '/pricing' },
            ],
          },
        });
        const { id } = assertStatus(response, 200, 'create funnel').body;

        return { id: id as string, path: timesPath(websiteId, id) };
      };

      const owned = await createFunnel(ownedWebsite.id);
      const shared = await createFunnel(teamWebsite.id);
      const adminOwned = await createFunnel(adminWebsite.id);
      // The query is validated before the permission check.
      const query = { params: dateRange(seed) };
      // The throwaway websites have no traffic, so there are no times to take a median of.
      const noTimes = { total: null, steps: [null, null] };

      const hostileOwned = await viewer.get(owned.path, query);
      const hostileTeam = await viewer.get(shared.path, query);
      // Another website's funnel is not reachable through a website the caller owns.
      const swapped = await user.get(timesPath(ownedWebsite.id, adminOwned.id), query);
      const owner = await user.get(owned.path, query);
      const collaborator = await user.get(shared.path, query);

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(swapped.status).toBe(404);
      expect(owner.status).toBe(200);
      expect(owner.body).toEqual(noTimes);
      expect(collaborator.status).toBe(200);
      expect(collaborator.body).toEqual(noTimes);
    } finally {
      for (const { id } of [ownedWebsite, teamWebsite, adminWebsite]) {
        await deleteWebsite(admin, id);
      }
    }
  });

  test('GET /api/websites/{websiteId}/funnels/{funnelId}/times denies a user removed from the team and keeps the funnel', async ({
    admin,
    api,
    seed,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;

      const steps = [
        { type: 'path', value: '/' },
        { type: 'path', value: '/pricing' },
      ];
      const funnel = await admin.post(`/api/websites/${sharedId}/funnels`, {
        name: uniqueName('ex-member-funnel'),
        parameters: { window: 60, steps },
      });
      expect(funnel.status).toBe(200);

      const funnelPath = `/api/websites/${sharedId}/funnels/${funnel.body.id}`;
      const path = `${funnelPath}/times`;
      const query = { params: dateRange(seed) };
      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can read the times on the team website.
      const allowed = await member.get(path, query);
      expect(allowed.status).toBe(200);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(funnelPath);
      const denied = await member.get(path, query);
      // A write with the stale login is denied too, so the funnel can only be unchanged by denial.
      const deniedWrite = await member.post(funnelPath, {
        name: uniqueName('ex-member-renamed'),
        parameters: { window: 60, steps },
      });
      const after = await admin.get(funnelPath);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(deniedWrite.status).toBe(401);
      // The funnel is unchanged after the denied write.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('GET /api/websites/{websiteId}/funnels/{funnelId}/times denies a hostile user swapping in another parent website', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // The viewer owns nothing, so its "own" parents are websites it has no access to. Deleting the
    // throwaway websites also removes the funnels created on them.
    let personalWebsiteId = '';
    let otherWebsiteId = '';

    try {
      personalWebsiteId = (await createWebsite(user)).id;
      otherWebsiteId = (await createWebsite(admin)).id;

      const created = await user.post(`/api/websites/${personalWebsiteId}/funnels`, {
        name: uniqueName('funnel'),
        parameters: {
          window: 60,
          steps: [
            { type: 'path', value: '/' },
            { type: 'path', value: '/pricing' },
          ],
        },
      });
      const { id: funnelId, name } = assertStatus(created, 200, 'create funnel').body;
      const ownedPath = `/api/websites/${personalWebsiteId}/funnels/${funnelId}`;
      // The query is validated before the permission check.
      const query = { params: dateRange(seed) };

      for (const parentId of [seed.website.id, otherWebsiteId, UNKNOWN_UUID]) {
        const swapped = await viewer.get(
          `/api/websites/${parentId}/funnels/${funnelId}/times`,
          query,
        );

        expect([401, 404]).toContain(swapped.status);
        expect(swapped.text).not.toContain('/pricing');
      }

      // The owner's funnel is unchanged after the denied reads.
      const after = await user.get(ownedPath);

      expect(after.status).toBe(200);
      expect(after.body).toMatchObject({
        id: funnelId,
        websiteId: personalWebsiteId,
        name,
        parameters: { window: 60 },
      });
    } finally {
      for (const id of [personalWebsiteId, otherWebsiteId]) {
        if (id) {
          await deleteWebsite(admin, id);
        }
      }
    }
  });

  test('GET /api/websites/{websiteId}/funnels/{funnelId}/times denies an attacker who owns the swapped-in parent website', async ({
    admin,
    user,
    api,
    seed,
  }) => {
    const attackerUser = await createUser(admin);
    let ownerWebsiteId = '';
    let attackerWebsiteId = '';

    try {
      const attacker = api.bearer(
        await login(api, { username: attackerUser.username, password: attackerUser.password }),
      );

      ownerWebsiteId = (await createWebsite(user)).id;
      attackerWebsiteId = (await createWebsite(attacker)).id;

      const funnel = {
        window: 60,
        steps: [
          { type: 'path', value: '/' },
          { type: 'path', value: '/pricing' },
        ],
      };
      // The query is validated before the permission check.
      const query = { params: dateRange(seed) };

      // The attacker really controls its own parent: it can create a funnel there and read its times.
      const own = await attacker.post(`/api/websites/${attackerWebsiteId}/funnels`, {
        name: uniqueName('funnel'),
        parameters: funnel,
      });
      const attackerFunnelId = assertStatus(own, 200, 'create attacker funnel').body.id;
      const attackerTimes = await attacker.get(
        `/api/websites/${attackerWebsiteId}/funnels/${attackerFunnelId}/times`,
        query,
      );

      expect(attackerTimes.status).toBe(200);

      const created = await user.post(`/api/websites/${ownerWebsiteId}/funnels`, {
        name: uniqueName('funnel'),
        parameters: funnel,
      });
      const { id: ownerFunnelId, name } = assertStatus(created, 200, 'create owner funnel').body;
      const ownerPath = `/api/websites/${ownerWebsiteId}/funnels/${ownerFunnelId}`;

      const swapped = await attacker.get(
        `/api/websites/${attackerWebsiteId}/funnels/${ownerFunnelId}/times`,
        query,
      );

      expect([401, 404]).toContain(swapped.status);
      expect(swapped.text).not.toContain('/pricing');
      expect(swapped.text).not.toContain(ownerFunnelId);

      // The owner's funnel is unchanged after the denied read.
      const after = await user.get(ownerPath);

      expect(after.status).toBe(200);
      expect(after.body).toMatchObject({
        id: ownerFunnelId,
        websiteId: ownerWebsiteId,
        name,
        parameters: { window: 60 },
      });
    } finally {
      for (const id of [ownerWebsiteId, attackerWebsiteId]) {
        if (id) {
          await deleteWebsite(admin, id);
        }
      }

      await deleteUser(admin, attackerUser.id);
    }
  });

  test('GET /api/websites/{websiteId}/daterange is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` owns website2 and is a team member; admin would bypass both permission checks.
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const owner = await user.get(`/api/websites/${seed.website2.id}/daterange`);
      const collaborator = await user.get(`/api/websites/${teamWebsite.id}/daterange`);
      const hostileOwned = await viewer.get(`/api/websites/${seed.website2.id}/daterange`);
      const hostileTeam = await viewer.get(`/api/websites/${teamWebsite.id}/daterange`);

      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
    } finally {
      await deleteWebsite(admin, teamWebsite.id);
    }
  });

  test('GET /api/websites/{websiteId}/daterange denies a user removed from the team and keeps the website', async ({
    admin,
    api,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;

      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can read the team website's data window.
      const allowed = await member.get(`/api/websites/${sharedId}/daterange`);
      expect(allowed.status).toBe(200);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(`/api/websites/${sharedId}`);
      const denied = await member.get(`/api/websites/${sharedId}/daterange`);
      const deniedWrite = await member.post(`/api/websites/${sharedId}`, {
        name: uniqueName('ex-member'),
      });
      const after = await admin.get(`/api/websites/${sharedId}`);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(deniedWrite.status).toBe(401);
      // The website is unchanged.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('GET /api/websites/{websiteId}/export denies a user removed from the team and keeps the website', async ({
    admin,
    api,
    seed,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;

      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );
      const params = dateRange(seed);

      // While still a member the same login can export the team website.
      const allowed = await member.get(`/api/websites/${sharedId}/export`, { params });
      expect(allowed.status).toBe(200);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(`/api/websites/${sharedId}`);
      const denied = await member.get(`/api/websites/${sharedId}/export`, { params });
      const deniedWrite = await member.post(`/api/websites/${sharedId}`, {
        name: uniqueName('ex-member'),
      });
      const after = await admin.get(`/api/websites/${sharedId}`);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(deniedWrite.status).toBe(401);
      // The website is unchanged.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('GET /api/websites/{websiteId}/export returns a zip archive', async ({
    admin,
    share,
    seed,
  }) => {
    const response = await admin.get(`/api/websites/${seed.website.id}/export`, {
      params: dateRange(seed),
    });
    const shared = await (await share()).get(`/api/websites/${seed.website.id}/export`, {
      params: dateRange(seed),
    });
    const missingRange = await admin.get(`/api/websites/${seed.website.id}/export`);

    expect(response.status).toBe(200);
    // base64 of the "PK\x03\x04" zip signature
    expect(response.body.zip).toMatch(/^UEsDB/);
    expect(shared.status).toBe(401);
    expect(missingRange.status).toBe(400);
  });

  test('GET /api/websites/{websiteId}/export is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` owns website2 and is a team member; admin would bypass the permission check.
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const ownedPath = `/api/websites/${seed.website2.id}/export`;
      const teamPath = `/api/websites/${teamWebsite.id}/export`;
      const params = dateRange(seed);

      const owner = await user.get(ownedPath, { params });
      const collaborator = await user.get(teamPath, { params });
      const hostileOwned = await viewer.get(ownedPath, { params });
      const hostileTeam = await viewer.get(teamPath, { params });

      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
    } finally {
      await deleteWebsite(admin, teamWebsite.id);
    }
  });

  test('POST /api/websites/{websiteId}/reset clears the website data', async ({
    admin,
    api,
    user,
  }) => {
    await api.post('/api/send', {
      type: 'event',
      payload: { website: websiteId, hostname: HOSTNAME, url: '/reset', ip: '10.0.9.3' },
    });

    const denied = await user.post(`/api/websites/${websiteId}/reset`);
    const response = await admin.post(`/api/websites/${websiteId}/reset`);
    const website = await admin.get(`/api/websites/${websiteId}`);

    expect(denied.status).toBe(401);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true });
    expect(website.body.resetAt).toBeTruthy();
  });

  test('POST /api/websites/{websiteId}/reset is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` owns a throwaway website and is a team member; admin would bypass the permission check.
    const ownedWebsite = await createWebsite(user);
    const teamWebsite = await createWebsite(admin, { teamId: seed.team.id });

    try {
      const resetPath = (id: string) => `/api/websites/${id}/reset`;

      const hostileOwned = await viewer.post(resetPath(ownedWebsite.id));
      const hostileTeam = await viewer.post(resetPath(teamWebsite.id));
      const owner = await user.post(resetPath(ownedWebsite.id));
      const collaborator = await user.post(resetPath(teamWebsite.id));

      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
    } finally {
      await deleteWebsite(admin, ownedWebsite.id);
      await deleteWebsite(admin, teamWebsite.id);
    }
  });

  test('POST /api/websites/{websiteId}/reset denies a view-only user even with a team manager role', async ({
    admin,
    api,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      const demoted = await admin.post(`/api/users/${created.id}`, { role: ROLES.viewOnly });

      expect(joined.status).toBe(200);
      expect(demoted.status).toBe(200);
      expect(demoted.body).toMatchObject({ id: created.id, role: ROLES.viewOnly });

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;

      const viewOnly = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      const before = await admin.get(`/api/websites/${sharedId}`);
      const denied = await viewOnly.post(`/api/websites/${sharedId}/reset`);
      const after = await admin.get(`/api/websites/${sharedId}`);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(denied.body).not.toEqual({ ok: true });
      // The website is unchanged: resetAt was not set.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('POST /api/websites/{websiteId}/reset denies a user removed from the team and keeps the website', async ({
    admin,
    api,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;

      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can reset the team website.
      const allowed = await member.post(`/api/websites/${sharedId}/reset`);
      expect(allowed.status).toBe(200);
      expect(allowed.body).toEqual({ ok: true });

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(`/api/websites/${sharedId}`);
      const denied = await member.post(`/api/websites/${sharedId}/reset`);
      const after = await admin.get(`/api/websites/${sharedId}`);

      expect(before.status).toBe(200);
      expect(before.body).toMatchObject({ id: sharedId });
      expect(before.body.resetAt).toBeTruthy();
      expect(denied.status).toBe(401);
      expect(denied.body).not.toEqual({ ok: true });
      // The website is unchanged: the denied reset did not touch resetAt.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('POST /api/websites/{websiteId}/transfer moves a website between owners', async ({
    admin,
    user,
    seed,
  }) => {
    const toTeam = await admin.post(`/api/websites/${websiteId}/transfer`, { teamId });
    const toUser = await admin.post(`/api/websites/${websiteId}/transfer`, {
      userId: seed.admin.id,
    });
    const empty = await admin.post(`/api/websites/${websiteId}/transfer`, {});
    const denied = await user.post(`/api/websites/${websiteId}/transfer`, { userId: seed.user.id });

    expect(toTeam.status).toBe(200);
    expect(toTeam.body).toMatchObject({ teamId, userId: null });
    expect(toUser.status).toBe(200);
    expect(toUser.body).toMatchObject({ teamId: null, userId: seed.admin.id });
    expect(empty.status).toBe(400);
    expect(denied.status).toBe(401);
  });

  test('POST /api/websites/{websiteId}/transfer allows the owner, not team members or unrelated users', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` owns one website and the destination team, but is only a member of the other team.
    const ownedWebsite = await createWebsite(user);
    const destination = await createTeam(user);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      sharedId = (await createWebsite(admin, { teamId: team.id })).id;

      const ownedPath = `/api/websites/${ownedWebsite.id}/transfer`;
      const sharedPath = `/api/websites/${sharedId}/transfer`;

      const hostileOwned = await viewer.post(ownedPath, { teamId: destination.id });
      const hostileShared = await viewer.post(sharedPath, { userId: seed.viewer.id });
      // `viewer` is view-only, so also check a regular user before they join the team.
      const nonMember = await user.post(sharedPath, { userId: seed.user.id });
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: seed.user.id,
        role: 'team-member',
      });
      assertStatus(joined, 200, 'add team member');

      const collaboratorToUser = await user.post(sharedPath, { userId: seed.user.id });
      const collaboratorToTeam = await user.post(sharedPath, { teamId: destination.id });
      const ownedKept = await admin.get(`/api/websites/${ownedWebsite.id}`);
      const sharedKept = await admin.get(`/api/websites/${sharedId}`);
      const owner = await user.post(ownedPath, { teamId: destination.id });

      expect(hostileOwned.status).toBe(401);
      expect(hostileShared.status).toBe(401);
      expect(nonMember.status).toBe(401);
      expect(collaboratorToUser.status).toBe(401);
      expect(collaboratorToTeam.status).toBe(401);
      expect(ownedKept.body).toMatchObject({ userId: seed.user.id, teamId: null });
      expect(sharedKept.body).toMatchObject({ userId: null, teamId: team.id });
      expect(owner.status).toBe(200);
      expect(owner.body).toMatchObject({
        id: ownedWebsite.id,
        userId: null,
        teamId: destination.id,
      });
    } finally {
      await deleteWebsite(admin, ownedWebsite.id);
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, destination.id);
      await deleteTeam(admin, team.id);
    }
  });

  test('DELETE /api/websites/{websiteId} deletes a website', async ({ admin, user }) => {
    const denied = await user.del(`/api/websites/${teamWebsiteId}`);
    const response = await admin.del(`/api/websites/${websiteId}`);
    const gone = await admin.get(`/api/websites/${websiteId}`);

    expect(denied.status).toBe(401);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true });
    expect(gone.body).toBeNull();

    websiteId = '';
  });

  test('DELETE /api/websites/{websiteId} allows the owner and team members, not unrelated users', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // `user` owns one website and is only a member of the team that owns the other.
    const team = await createTeam(admin);
    let ownedId = '';
    let sharedId = '';

    try {
      const member = await admin.post(`/api/teams/${team.id}/users`, {
        userId: seed.user.id,
        role: 'team-member',
      });
      assertStatus(member, 200, 'add team member');

      ownedId = (await createWebsite(user)).id;
      sharedId = (await createWebsite(admin, { teamId: team.id })).id;

      for (const id of [ownedId, sharedId]) {
        const denied = await viewer.del(`/api/websites/${id}`);
        const kept = await admin.get(`/api/websites/${id}`);

        expect(denied.status).toBe(401);
        expect(kept.body).toMatchObject({ id });
      }

      const owner = await user.del(`/api/websites/${ownedId}`);
      const collaborator = await user.del(`/api/websites/${sharedId}`);

      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
    } finally {
      for (const id of [ownedId, sharedId]) {
        if (id) {
          await deleteWebsite(admin, id);
        }
      }

      await deleteTeam(admin, team.id);
    }
  });

  test('DELETE /api/websites/{websiteId} denies a view-only user even with a team manager role', async ({
    admin,
    api,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      const demoted = await admin.post(`/api/users/${created.id}`, { role: ROLES.viewOnly });

      expect(joined.status).toBe(200);
      expect(demoted.status).toBe(200);
      expect(demoted.body).toMatchObject({ id: created.id, role: ROLES.viewOnly });

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;

      const viewOnly = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      const before = await admin.get(`/api/websites/${sharedId}`);
      const denied = await viewOnly.del(`/api/websites/${sharedId}`);
      const after = await admin.get(`/api/websites/${sharedId}`);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(denied.body).not.toEqual({ ok: true });
      // The website is unchanged.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('DELETE /api/websites/{websiteId} denies a user removed from the team and keeps the website', async ({
    admin,
    api,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;

      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can read the team website.
      const allowed = await member.get(`/api/websites/${sharedId}`);
      expect(allowed.status).toBe(200);
      expect(allowed.body).toMatchObject({ id: sharedId });

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(`/api/websites/${sharedId}`);
      const denied = await member.del(`/api/websites/${sharedId}`);
      const after = await admin.get(`/api/websites/${sharedId}`);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(denied.body).not.toEqual({ ok: true });
      // The website is unchanged.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('GET /api/websites/{websiteId} denies a user removed from the team and keeps the website', async ({
    admin,
    api,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;

      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can read the team website.
      const allowed = await member.get(`/api/websites/${sharedId}`);
      expect(allowed.status).toBe(200);
      expect(allowed.body).toMatchObject({ id: sharedId, teamId: team.id });

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(`/api/websites/${sharedId}`);
      const denied = await member.get(`/api/websites/${sharedId}`);
      const deniedWrite = await member.post(`/api/websites/${sharedId}`, {
        name: uniqueName('ex-member'),
      });
      const after = await admin.get(`/api/websites/${sharedId}`);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(denied.body).not.toMatchObject({ id: sharedId });
      expect(deniedWrite.status).toBe(401);
      // The website is unchanged.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('POST /api/websites/{websiteId} denies a user removed from the team and keeps the website', async ({
    admin,
    api,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;

      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can update the team website.
      const memberName = uniqueName('member-update');
      const allowed = await member.post(`/api/websites/${sharedId}`, { name: memberName });
      expect(allowed.status).toBe(200);
      expect(allowed.body).toMatchObject({ id: sharedId, name: memberName });

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(`/api/websites/${sharedId}`);
      const denied = await member.post(`/api/websites/${sharedId}`, {
        name: uniqueName('ex-member'),
      });
      const after = await admin.get(`/api/websites/${sharedId}`);

      expect(before.status).toBe(200);
      expect(before.body).toMatchObject({ id: sharedId, name: memberName });
      expect(denied.status).toBe(401);
      // The website is unchanged.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('POST /api/websites/{websiteId} denies a view-only user even with a team manager role', async ({
    admin,
    api,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      const demoted = await admin.post(`/api/users/${created.id}`, { role: ROLES.viewOnly });

      expect(joined.status).toBe(200);
      expect(demoted.status).toBe(200);
      expect(demoted.body).toMatchObject({ id: created.id, role: ROLES.viewOnly });

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;

      const viewOnly = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      const before = await admin.get(`/api/websites/${sharedId}`);
      const denied = await viewOnly.post(`/api/websites/${sharedId}`, {
        name: uniqueName('view-only'),
        domain: uniqueDomain(),
      });
      const after = await admin.get(`/api/websites/${sharedId}`);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      // The website is unchanged.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('POST /api/websites/{websiteId}/funnels denies a view-only user even with a team manager role', async ({
    admin,
    api,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      const demoted = await admin.post(`/api/users/${created.id}`, { role: ROLES.viewOnly });

      expect(joined.status).toBe(200);
      expect(demoted.status).toBe(200);
      expect(demoted.body).toMatchObject({ id: created.id, role: ROLES.viewOnly });

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;

      const viewOnly = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      const funnelsPath = `/api/websites/${sharedId}/funnels`;
      const before = await admin.get(funnelsPath);
      // The body is validated before the permission check, and a funnel needs two steps.
      const denied = await viewOnly.post(funnelsPath, {
        name: uniqueName('view-only'),
        parameters: {
          window: 60,
          steps: [
            { type: 'path', value: '/' },
            { type: 'path', value: '/pricing' },
          ],
        },
      });
      const after = await admin.get(funnelsPath);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      // No funnel was created.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('DELETE /api/websites/{websiteId}/funnels/{funnelId} denies a view-only user even with a team manager role', async ({
    admin,
    api,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      const demoted = await admin.post(`/api/users/${created.id}`, { role: ROLES.viewOnly });

      expect(joined.status).toBe(200);
      expect(demoted.status).toBe(200);
      expect(demoted.body).toMatchObject({ id: created.id, role: ROLES.viewOnly });

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;

      const funnel = await admin.post(`/api/websites/${sharedId}/funnels`, {
        name: uniqueName('view-only'),
        parameters: {
          window: 60,
          steps: [
            { type: 'path', value: '/' },
            { type: 'path', value: '/pricing' },
          ],
        },
      });

      expect(funnel.status).toBe(200);

      const path = `/api/websites/${sharedId}/funnels/${funnel.body.id}`;
      const viewOnly = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      const before = await admin.get(path);
      const denied = await viewOnly.del(path);
      const after = await admin.get(path);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      // The funnel is unchanged.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('POST /api/websites/{websiteId}/funnels/{funnelId} denies a view-only user even with a team manager role', async ({
    admin,
    api,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      const demoted = await admin.post(`/api/users/${created.id}`, { role: ROLES.viewOnly });

      expect(joined.status).toBe(200);
      expect(demoted.status).toBe(200);
      expect(demoted.body).toMatchObject({ id: created.id, role: ROLES.viewOnly });

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;

      // The body is validated before the permission check, and a funnel needs two steps.
      const definition = (window: number) => ({
        name: uniqueName('view-only'),
        parameters: {
          window,
          steps: [
            { type: 'path', value: '/' },
            { type: 'path', value: '/pricing' },
          ],
        },
      });
      const funnel = await admin.post(`/api/websites/${sharedId}/funnels`, definition(60));

      expect(funnel.status).toBe(200);

      const path = `/api/websites/${sharedId}/funnels/${funnel.body.id}`;
      const viewOnly = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      const before = await admin.get(path);
      const denied = await viewOnly.post(path, definition(30));
      const after = await admin.get(path);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      // The funnel is unchanged.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('POST /api/websites/{websiteId}/goals denies a view-only user even with a team manager role', async ({
    admin,
    api,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      const demoted = await admin.post(`/api/users/${created.id}`, { role: ROLES.viewOnly });

      expect(joined.status).toBe(200);
      expect(demoted.status).toBe(200);
      expect(demoted.body).toMatchObject({ id: created.id, role: ROLES.viewOnly });

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;

      const viewOnly = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      const goalsPath = `/api/websites/${sharedId}/goals`;
      const before = await admin.get(goalsPath);
      // The body is validated before the permission check.
      const denied = await viewOnly.post(goalsPath, {
        name: uniqueName('view-only'),
        parameters: { type: 'path', value: '/' },
      });
      const after = await admin.get(goalsPath);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      // No goal was created.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('POST /api/websites/{websiteId}/goals denies a user removed from the team and keeps the goals', async ({
    admin,
    api,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;

      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      const goalsPath = `/api/websites/${sharedId}/goals`;

      // While still a member the same login can create a goal on the team website.
      const allowed = await member.post(goalsPath, {
        name: uniqueName('ex-member'),
        parameters: { type: 'path', value: '/' },
      });
      expect(allowed.status).toBe(200);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(goalsPath);

      // The body is validated before the permission check.
      const denied = await member.post(goalsPath, {
        name: uniqueName('ex-member'),
        parameters: { type: 'path', value: '/' },
      });

      const after = await admin.get(goalsPath);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      // No goal was created after the removal.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('DELETE /api/websites/{websiteId}/goals/{goalId} denies a view-only user even with a team manager role', async ({
    admin,
    api,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';
    let goalId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      const demoted = await admin.post(`/api/users/${created.id}`, { role: ROLES.viewOnly });

      expect(joined.status).toBe(200);
      expect(demoted.status).toBe(200);
      expect(demoted.body).toMatchObject({ id: created.id, role: ROLES.viewOnly });

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;
      const goalRes = await admin.post(`/api/websites/${sharedId}/goals`, {
        name: uniqueName('view-only'),
        parameters: { type: 'path', value: '/' },
      });
      expect(goalRes.status).toBe(200);
      goalId = goalRes.body.id;

      const viewOnly = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      const goalPath = `/api/websites/${sharedId}/goals/${goalId}`;
      const before = await admin.get(goalPath);
      const denied = await viewOnly.del(goalPath);
      const after = await admin.get(goalPath);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      // The goal is unchanged.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('DELETE /api/websites/{websiteId}/goals/{goalId} denies a user removed from the team and keeps the goal', async ({
    admin,
    api,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;
      const goalRes = await admin.post(`/api/websites/${sharedId}/goals`, {
        name: uniqueName('ex-member'),
        parameters: { type: 'path', value: '/' },
      });
      const goalId = assertStatus(goalRes, 200, 'create goal').body.id;
      const goalPath = `/api/websites/${sharedId}/goals/${goalId}`;

      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can read the goal (a delete would destroy it).
      const allowed = await member.get(goalPath);
      expect(allowed.status).toBe(200);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(goalPath);
      const denied = await member.del(goalPath);
      const after = await admin.get(goalPath);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      // The goal is unchanged.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('GET /api/websites/{websiteId}/goals/{goalId} denies a user removed from the team and keeps the goal', async ({
    admin,
    api,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;
      const name = uniqueName('ex-member');
      const goalRes = await admin.post(`/api/websites/${sharedId}/goals`, {
        name,
        parameters: { type: 'path', value: '/' },
      });
      const goalId = assertStatus(goalRes, 200, 'create goal').body.id;
      const goalPath = `/api/websites/${sharedId}/goals/${goalId}`;

      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can read the goal.
      const allowed = await member.get(goalPath);
      expect(allowed.status).toBe(200);
      expect(allowed.body).toMatchObject({ id: goalId, name });

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(goalPath);
      const denied = await member.get(goalPath);
      const deniedWrite = await member.post(goalPath, {
        name: uniqueName('ex-member-renamed'),
        parameters: { type: 'path', value: '/changed' },
      });
      const after = await admin.get(goalPath);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(denied.text).not.toContain(name);
      expect(deniedWrite.status).toBe(401);
      // The goal is unchanged after the denied write.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('POST /api/websites/{websiteId}/goals/{goalId} denies a user removed from the team and keeps the goal', async ({
    admin,
    api,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;
      const goalRes = await admin.post(`/api/websites/${sharedId}/goals`, {
        name: uniqueName('ex-member'),
        parameters: { type: 'path', value: '/' },
      });
      const goalId = assertStatus(goalRes, 200, 'create goal').body.id;
      const goalPath = `/api/websites/${sharedId}/goals/${goalId}`;

      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can update the goal.
      const memberName = uniqueName('ex-member-updated');
      const allowed = await member.post(goalPath, {
        name: memberName,
        parameters: { type: 'path', value: '/' },
      });
      expect(allowed.status).toBe(200);
      expect(allowed.body).toMatchObject({ id: goalId, name: memberName });

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(goalPath);
      const denied = await member.post(goalPath, {
        name: uniqueName('ex-member-renamed'),
        parameters: { type: 'path', value: '/changed' },
      });
      const after = await admin.get(goalPath);

      expect(before.status).toBe(200);
      expect(before.body).toMatchObject({ id: goalId, name: memberName });
      expect(denied.status).toBe(401);
      // The goal is unchanged after the denied write.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('DELETE /api/websites/{websiteId}/sessions/{sessionId} denies a view-only user even with a team manager role', async ({
    admin,
    api,
    seed,
  }) => {
    test.skip(seed.db === 'clickhouse', 'Session deletion requires relational storage');

    const created = await createUser(admin);
    const team = await createTeam(admin);
    let sharedId = '';

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      const demoted = await admin.post(`/api/users/${created.id}`, { role: ROLES.viewOnly });

      expect(joined.status).toBe(200);
      expect(demoted.status).toBe(200);
      expect(demoted.body).toMatchObject({ id: created.id, role: ROLES.viewOnly });

      sharedId = (await createWebsite(admin, { teamId: team.id })).id;

      const sent = await api.post('/api/send', {
        type: 'event',
        payload: {
          website: sharedId,
          hostname: 'x.test',
          url: '/',
          ip: '10.0.9.23',
          userAgent: PERSONAS[0].userAgent,
        },
      });

      expect(sent.status).toBe(200);

      let sessionId = '';
      await expect
        .poll(
          async () => {
            const sessions = await admin.get(`/api/websites/${sharedId}/sessions`, {
              params: { startAt: Date.now() - 60 * 60 * 1000, endAt: Date.now() },
            });
            sessionId = sessions.body?.data?.[0]?.id ?? '';
            return sessionId;
          },
          { timeout: 15_000 },
        )
        .not.toBe('');

      const viewOnly = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      const sessionPath = `/api/websites/${sharedId}/sessions/${sessionId}`;
      const before = await admin.get(sessionPath);
      const denied = await viewOnly.del(sessionPath);
      const after = await admin.get(sessionPath);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      // The session is unchanged.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });
});
