import { expect, test } from './fixtures';
import { login } from './helpers/auth';
import { ROLES, UNKNOWN_UUID } from './helpers/constants';
import { dateRange } from './helpers/dates';
import {
  assertStatus,
  createTeam,
  createUser,
  createWebsite,
  deleteTeam,
  deleteUser,
  deleteWebsite,
  uniqueName,
} from './helpers/entities';

test.describe('Segments', () => {
  test.describe.configure({ mode: 'serial' });

  const parameters = {
    filters: [{ name: 'path', operator: 'eq', value: '/pricing' }],
    match: 'all',
  };

  let websiteId = '';
  let segmentId = '';
  let cohortId = '';
  let seedSegmentId = '';
  let base = '';

  test.beforeAll(async ({ admin }) => {
    websiteId = (await createWebsite(admin)).id;
    base = `/api/websites/${websiteId}/segments`;
  });

  test.afterAll(async ({ admin, seed }) => {
    if (seedSegmentId) {
      await admin.del(`/api/websites/${seed.website.id}/segments/${seedSegmentId}`);
    }

    if (websiteId) {
      await deleteWebsite(admin, websiteId);
    }
  });

  test('POST /api/websites/{websiteId}/segments creates a segment', async ({ admin }) => {
    const name = uniqueName('segment');
    const response = await admin.post(base, { type: 'segment', name, parameters });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      id: expect.any(String),
      websiteId,
      type: 'segment',
      name,
      parameters,
      createdAt: expect.any(String),
    });

    segmentId = response.body.id;
  });

  test('POST /api/websites/{websiteId}/segments creates a cohort', async ({ admin }) => {
    const name = uniqueName('cohort');
    const response = await admin.post(base, {
      type: 'cohort',
      name,
      parameters: { ...parameters, dateRange: '30d', action: { type: 'event', value: 'signup' } },
    });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ websiteId, type: 'cohort', name });

    cohortId = response.body.id;
  });

  test('POST /api/websites/{websiteId}/segments validates and requires permission', async ({
    admin,
    user,
    viewer,
    api,
  }) => {
    const badType = await admin.post(base, { type: 'nope', name: 'x', parameters });
    const missingParams = await admin.post(base, { type: 'segment', name: 'x' });
    const badOperator = await admin.post(base, {
      type: 'segment',
      name: 'x',
      parameters: { filters: [{ name: 'path', operator: 'nope', value: '/' }] },
    });
    const tooLong = await admin.post(base, { type: 'segment', name: 'x'.repeat(201), parameters });
    const notOwner = await user.post(base, { type: 'segment', name: 'x', parameters });
    const denied = await viewer.post(base, { type: 'segment', name: 'x', parameters });
    const anonymous = await api.post(base, { type: 'segment', name: 'x', parameters });

    expect(badType.status).toBe(400);
    expect(missingParams.status).toBe(400);
    expect(badOperator.status).toBe(400);
    expect(tooLong.status).toBe(400);
    expect(notOwner.status).toBe(401);
    expect(denied.status).toBe(401);
    expect(anonymous.status).toBe(401);
  });

  test('POST /api/websites/{websiteId}/segments is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // Admins bypass the update check, so both allowed roles use a regular user.
    const teamWebsiteId = (await createWebsite(admin, { teamId: seed.team.id })).id;
    const body = { type: 'segment', name: 'authz', parameters };

    try {
      const owner = await user.post(`/api/websites/${seed.website2.id}/segments`, body);
      const collaborator = await user.post(`/api/websites/${teamWebsiteId}/segments`, body);
      const hostilePersonal = await viewer.post(`/api/websites/${seed.website2.id}/segments`, body);
      const hostileTeam = await viewer.post(`/api/websites/${teamWebsiteId}/segments`, body);

      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
      expect(hostilePersonal.status).toBe(401);
      expect(hostileTeam.status).toBe(401);

      await user.del(`/api/websites/${seed.website2.id}/segments/${owner.body.id}`);
    } finally {
      await deleteWebsite(admin, teamWebsiteId);
    }
  });

  test('POST /api/websites/{websiteId}/segments denies a view-only user even with a team manager role', async ({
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
      const path = `/api/websites/${sharedId}/segments`;

      const before = await admin.get(path, { params: { type: 'segment' } });
      const denied = await viewOnly.post(path, {
        type: 'segment',
        name: uniqueName('view-only'),
        parameters,
      });
      const after = await admin.get(path, { params: { type: 'segment' } });

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      // The website's segments are unchanged.
      expect(after.status).toBe(200);
      expect(after.body.data).toHaveLength(0);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('GET /api/websites/{websiteId}/segments lists segments by type', async ({
    admin,
    viewer,
    share,
    seed,
  }) => {
    const segments = await admin.get(base, { params: { type: 'segment' } });
    const cohorts = await admin.get(base, { params: { type: 'cohort' } });
    const search = await admin.get(base, {
      params: { type: 'segment', search: 'zzz-no-such-segment' },
    });
    const missingType = await admin.get(base);
    const badType = await admin.get(base, { params: { type: 'nope' } });
    const denied = await viewer.get(base, { params: { type: 'segment' } });
    const shared = await (await share()).get(`/api/websites/${seed.website.id}/segments`, {
      params: { type: 'segment' },
    });

    expect(segments.status).toBe(200);
    expect(segments.body).toMatchObject({
      data: expect.any(Array),
      count: 1,
      page: 1,
      pageSize: expect.any(Number),
    });
    expect(segments.body.data[0]).toMatchObject({ id: segmentId, type: 'segment', parameters });
    expect(cohorts.body.data.map((s: any) => s.id)).toEqual([cohortId]);
    expect(search.body.data).toHaveLength(0);
    expect(missingType.status).toBe(400);
    expect(badType.status).toBe(400);
    expect(denied.status).toBe(401);
    expect(shared.status).toBe(200);
  });

  test('GET /api/websites/{websiteId}/segments denies a user removed from the team and keeps the website', async ({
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
      const path = `/api/websites/${sharedId}/segments`;

      // While still a member the same login can list the team website's segments.
      const allowed = await member.get(path, { params: { type: 'segment' } });
      expect(allowed.status).toBe(200);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(`/api/websites/${sharedId}`);

      const denied = await member.get(path, { params: { type: 'segment' } });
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

  test('GET /api/websites/{websiteId}/segments/{segmentId} returns a segment', async ({
    admin,
    viewer,
  }) => {
    const response = await admin.get(`${base}/${segmentId}`);
    const denied = await viewer.get(`${base}/${segmentId}`);
    const unknown = await admin.get(`${base}/${UNKNOWN_UUID}`);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ id: segmentId, websiteId, type: 'segment', parameters });
    expect(denied.status).toBe(401);
    expect(unknown.status).toBe(404);
  });

  test('GET /api/websites/{websiteId}/segments/{segmentId} denies a hostile user swapping in another parent website', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // The viewer owns nothing, so its "own" parents are websites it has no access to. Deleting the
    // throwaway websites also removes the segments created on them.
    let personalWebsiteId = '';
    let otherWebsiteId = '';

    try {
      personalWebsiteId = (await createWebsite(user)).id;
      otherWebsiteId = (await createWebsite(admin)).id;

      const created = await user.post(`/api/websites/${personalWebsiteId}/segments`, {
        type: 'segment',
        name: uniqueName('segment'),
        parameters,
      });
      const { id: ownedSegmentId, name } = assertStatus(created, 200, 'create segment').body;
      const ownedPath = `/api/websites/${personalWebsiteId}/segments/${ownedSegmentId}`;

      for (const parentId of [seed.website.id, otherWebsiteId, UNKNOWN_UUID]) {
        const swapped = await viewer.get(`/api/websites/${parentId}/segments/${ownedSegmentId}`);

        expect([401, 404]).toContain(swapped.status);
        expect(swapped.text).not.toContain(name);
        expect(swapped.text).not.toContain(ownedSegmentId);
      }

      // The owner's segment is unchanged after the denied reads.
      const after = await user.get(ownedPath);

      expect(after.status).toBe(200);
      expect(after.body).toMatchObject({
        id: ownedSegmentId,
        websiteId: personalWebsiteId,
        type: 'segment',
        name,
        parameters,
      });
    } finally {
      for (const id of [personalWebsiteId, otherWebsiteId]) {
        if (id) {
          await deleteWebsite(admin, id);
        }
      }
    }
  });

  test('GET /api/websites/{websiteId}/segments/{segmentId} denies an attacker who owns the swapped-in parent website', async ({
    admin,
    user,
    api,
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

      // The attacker really controls its own parent: it can create and read a segment there.
      const own = assertStatus(
        await attacker.post(`/api/websites/${attackerWebsiteId}/segments`, {
          type: 'segment',
          name: uniqueName('attacker'),
          parameters,
        }),
        200,
        'attacker creates own segment',
      ).body;

      assertStatus(
        await attacker.get(`/api/websites/${attackerWebsiteId}/segments/${own.id}`),
        200,
        'attacker reads own segment',
      );

      const { id: ownerSegmentId, name } = assertStatus(
        await user.post(`/api/websites/${ownerWebsiteId}/segments`, {
          type: 'segment',
          name: uniqueName('segment'),
          parameters,
        }),
        200,
        'create owner segment',
      ).body;

      const swapped = await attacker.get(
        `/api/websites/${attackerWebsiteId}/segments/${ownerSegmentId}`,
      );

      expect([401, 404]).toContain(swapped.status);
      expect(swapped.text).not.toContain(name);
      expect(swapped.text).not.toContain(ownerSegmentId);

      // The owner's segment is unchanged after the denied read.
      const after = await user.get(`/api/websites/${ownerWebsiteId}/segments/${ownerSegmentId}`);

      expect(after.status).toBe(200);
      expect(after.body).toMatchObject({
        id: ownerSegmentId,
        websiteId: ownerWebsiteId,
        type: 'segment',
        name,
        parameters,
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

  test('POST /api/websites/{websiteId}/segments/{segmentId} updates a segment', async ({
    admin,
    user,
  }) => {
    const name = uniqueName('renamed');
    const updated = { filters: [{ name: 'path', operator: 'c', value: '/docs' }], match: 'any' };
    const response = await admin.post(`${base}/${segmentId}`, {
      type: 'segment',
      name,
      parameters: updated,
    });
    const invalid = await admin.post(`${base}/${segmentId}`, { name });
    const unknown = await admin.post(`${base}/${UNKNOWN_UUID}`, {
      type: 'segment',
      name,
      parameters: updated,
    });
    const denied = await user.post(`${base}/${segmentId}`, {
      type: 'segment',
      name,
      parameters: updated,
    });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ id: segmentId, name, parameters: updated });
    expect(invalid.status).toBe(400);
    expect(unknown.status).toBe(404);
    expect(denied.status).toBe(401);
  });

  test('POST /api/websites/{websiteId}/segments/{segmentId} is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // Admins bypass the update check, so both allowed roles use a regular user.
    const teamWebsiteId = (await createWebsite(admin, { teamId: seed.team.id })).id;
    const personalPath = `/api/websites/${seed.website2.id}/segments`;
    const teamPath = `/api/websites/${teamWebsiteId}/segments`;
    const create = { type: 'segment', name: 'authz', parameters };
    const update = { type: 'segment', name: 'authz-updated', parameters };
    let personalSegmentId = '';

    try {
      const personal = await user.post(personalPath, create);
      const team = await user.post(teamPath, create);

      expect(personal.status).toBe(200);
      expect(team.status).toBe(200);

      personalSegmentId = personal.body.id;

      const hostilePersonal = await viewer.post(`${personalPath}/${personalSegmentId}`, update);
      const hostileTeam = await viewer.post(`${teamPath}/${team.body.id}`, update);
      const owner = await user.post(`${personalPath}/${personalSegmentId}`, update);
      const collaborator = await user.post(`${teamPath}/${team.body.id}`, update);

      expect(hostilePersonal.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(owner.status).toBe(200);
      expect(owner.body).toMatchObject({ id: personalSegmentId, name: update.name });
      expect(collaborator.status).toBe(200);
      expect(collaborator.body).toMatchObject({ id: team.body.id, name: update.name });
    } finally {
      if (personalSegmentId) {
        await user.del(`${personalPath}/${personalSegmentId}`);
      }

      await deleteWebsite(admin, teamWebsiteId);
    }
  });

  test('POST /api/websites/{websiteId}/segments/{segmentId} denies a hostile user swapping in another parent website', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // The viewer owns nothing, so its "own" parents are websites it has no access to. Deleting the
    // throwaway websites also removes the segments created on them.
    let personalWebsiteId = '';
    let otherWebsiteId = '';

    try {
      personalWebsiteId = (await createWebsite(user)).id;
      otherWebsiteId = (await createWebsite(admin)).id;

      const created = await user.post(`/api/websites/${personalWebsiteId}/segments`, {
        type: 'segment',
        name: uniqueName('segment'),
        parameters,
      });
      const { id: ownedSegmentId, name } = assertStatus(created, 200, 'create segment').body;
      const ownedPath = `/api/websites/${personalWebsiteId}/segments/${ownedSegmentId}`;
      const update = {
        type: 'segment',
        name: uniqueName('hijacked'),
        parameters: { filters: [{ name: 'path', operator: 'eq', value: '/hijacked' }], match: 'any' },
      };

      for (const parentId of [seed.website.id, otherWebsiteId, UNKNOWN_UUID]) {
        const swapped = await viewer.post(
          `/api/websites/${parentId}/segments/${ownedSegmentId}`,
          update,
        );

        expect([401, 404]).toContain(swapped.status);
        expect(swapped.text).not.toContain(name);
        expect(swapped.text).not.toContain(ownedSegmentId);
      }

      // The owner's segment is unchanged after the denied writes.
      const after = await user.get(ownedPath);

      expect(after.status).toBe(200);
      expect(after.body).toMatchObject({
        id: ownedSegmentId,
        websiteId: personalWebsiteId,
        type: 'segment',
        name,
        parameters,
      });
    } finally {
      for (const id of [personalWebsiteId, otherWebsiteId]) {
        if (id) {
          await deleteWebsite(admin, id);
        }
      }
    }
  });

  test('POST /api/websites/{websiteId}/segments/{segmentId} denies an attacker who owns the swapped-in parent website', async ({
    admin,
    user,
    api,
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

      // The attacker really controls its own parent: it can create and update a segment there.
      const own = assertStatus(
        await attacker.post(`/api/websites/${attackerWebsiteId}/segments`, {
          type: 'segment',
          name: uniqueName('attacker'),
          parameters,
        }),
        200,
        'attacker creates own segment',
      ).body;

      assertStatus(
        await attacker.post(`/api/websites/${attackerWebsiteId}/segments/${own.id}`, {
          type: 'segment',
          name: uniqueName('attacker-updated'),
          parameters,
        }),
        200,
        'attacker updates own segment',
      );

      const { id: ownerSegmentId, name } = assertStatus(
        await user.post(`/api/websites/${ownerWebsiteId}/segments`, {
          type: 'segment',
          name: uniqueName('segment'),
          parameters,
        }),
        200,
        'create owner segment',
      ).body;

      const hijack = { filters: [{ name: 'path', operator: 'eq', value: '/hijacked' }], match: 'any' };
      const swapped = await attacker.post(
        `/api/websites/${attackerWebsiteId}/segments/${ownerSegmentId}`,
        { type: 'segment', name: uniqueName('hijacked'), parameters: hijack },
      );

      expect([401, 404]).toContain(swapped.status);
      expect(swapped.text).not.toContain(name);
      expect(swapped.text).not.toContain(ownerSegmentId);

      // The owner's segment is unchanged after the denied write.
      const after = await user.get(`/api/websites/${ownerWebsiteId}/segments/${ownerSegmentId}`);

      expect(after.status).toBe(200);
      expect(after.body).toMatchObject({
        id: ownerSegmentId,
        websiteId: ownerWebsiteId,
        type: 'segment',
        name,
        parameters,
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

  test('GET /api/websites/{websiteId}/stats accepts a segment filter', async ({ admin, seed }) => {
    const created = await admin.post(`/api/websites/${seed.website.id}/segments`, {
      type: 'segment',
      name: uniqueName('segment'),
      parameters,
    });

    expect(created.status).toBe(200);
    seedSegmentId = created.body.id;

    const stats = await admin.get(`/api/websites/${seed.website.id}/stats`, {
      params: dateRange(seed, { segment: seedSegmentId }),
    });

    expect(stats.status).toBe(200);
    expect(stats.body).toMatchObject({ pageviews: expect.anything(), visitors: expect.anything() });
  });

  test('DELETE /api/websites/{websiteId}/segments/{segmentId} deletes a segment', async ({
    admin,
    user,
  }) => {
    const denied = await user.del(`${base}/${segmentId}`);
    const response = await admin.del(`${base}/${segmentId}`);
    const cohort = await admin.del(`${base}/${cohortId}`);
    const gone = await admin.get(`${base}/${segmentId}`);
    const unknown = await admin.del(`${base}/${UNKNOWN_UUID}`);

    expect(denied.status).toBe(401);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true });
    expect(cohort.status).toBe(200);
    expect(gone.status).toBe(404);
    expect(unknown.status).toBe(404);

    segmentId = '';
    cohortId = '';
  });

  test('DELETE /api/websites/{websiteId}/segments/{segmentId} denies an attacker who owns the swapped-in parent website', async ({
    admin,
    user,
    api,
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

      // The attacker really controls its own parent: it can create and delete a segment there.
      const own = assertStatus(
        await attacker.post(`/api/websites/${attackerWebsiteId}/segments`, {
          type: 'segment',
          name: uniqueName('attacker'),
          parameters,
        }),
        200,
        'attacker creates own segment',
      ).body;

      assertStatus(
        await attacker.del(`/api/websites/${attackerWebsiteId}/segments/${own.id}`),
        200,
        'attacker deletes own segment',
      );

      const { id: ownerSegmentId, name } = assertStatus(
        await user.post(`/api/websites/${ownerWebsiteId}/segments`, {
          type: 'segment',
          name: uniqueName('segment'),
          parameters,
        }),
        200,
        'create owner segment',
      ).body;

      const swapped = await attacker.del(
        `/api/websites/${attackerWebsiteId}/segments/${ownerSegmentId}`,
      );

      expect([401, 404]).toContain(swapped.status);
      expect(swapped.text).not.toContain(name);

      const after = await user.get(`/api/websites/${ownerWebsiteId}/segments/${ownerSegmentId}`);

      expect(after.status).toBe(200);
      expect(after.body).toMatchObject({
        id: ownerSegmentId,
        websiteId: ownerWebsiteId,
        name,
        parameters,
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

  test('DELETE /api/websites/{websiteId}/segments/{segmentId} denies a view-only user even with a team manager role', async ({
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

      const segment = await admin.post(`/api/websites/${sharedId}/segments`, {
        type: 'segment',
        name: uniqueName('view-only'),
        parameters,
      });

      expect(segment.status).toBe(200);

      const path = `/api/websites/${sharedId}/segments/${segment.body.id}`;
      const viewOnly = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      const before = await admin.get(path);
      const denied = await viewOnly.del(path);
      const after = await admin.get(path);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      // The segment is unchanged.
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

  test('DELETE /api/websites/{websiteId}/segments/{segmentId} denies a user removed from the team and keeps the segment', async ({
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

      const segment = await admin.post(`/api/websites/${sharedId}/segments`, {
        type: 'segment',
        name: uniqueName('ex-member'),
        parameters,
      });
      expect(segment.status).toBe(200);

      const path = `/api/websites/${sharedId}/segments/${segment.body.id}`;
      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can read the team website's segment.
      const allowed = await member.get(path);
      expect(allowed.status).toBe(200);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(path);
      const denied = await member.del(path);
      const after = await admin.get(path);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      // The segment is unchanged.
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

  test('POST /api/websites/{websiteId}/segments/{segmentId} denies a view-only user even with a team manager role', async ({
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

      const segment = await admin.post(`/api/websites/${sharedId}/segments`, {
        type: 'segment',
        name: uniqueName('view-only'),
        parameters,
      });

      expect(segment.status).toBe(200);

      const path = `/api/websites/${sharedId}/segments/${segment.body.id}`;
      const viewOnly = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      const before = await admin.get(path);
      const denied = await viewOnly.post(path, {
        type: 'segment',
        name: uniqueName('changed'),
        parameters: { filters: [{ name: 'path', operator: 'c', value: '/changed' }], match: 'any' },
      });
      const after = await admin.get(path);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      // The segment is unchanged.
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

  test('POST /api/websites/{websiteId}/segments/{segmentId} denies a user removed from the team and keeps the segment', async ({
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

      const segment = await admin.post(`/api/websites/${sharedId}/segments`, {
        type: 'segment',
        name: uniqueName('ex-member'),
        parameters,
      });
      expect(segment.status).toBe(200);

      const path = `/api/websites/${sharedId}/segments/${segment.body.id}`;
      const member = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member the same login can update the team website's segment.
      const allowed = await member.post(path, {
        type: 'segment',
        name: uniqueName('member-update'),
        parameters,
      });
      expect(allowed.status).toBe(200);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(path);
      const denied = await member.post(path, {
        type: 'segment',
        name: uniqueName('changed'),
        parameters: { filters: [{ name: 'path', operator: 'c', value: '/changed' }], match: 'any' },
      });
      const after = await admin.get(path);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      // The segment is unchanged.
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
