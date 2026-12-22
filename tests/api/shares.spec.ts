import { expect, test } from './fixtures';
import { login } from './helpers/auth';
import { ENTITY_TYPE, ROLES, UNKNOWN_UUID } from './helpers/constants';
import { dateRange } from './helpers/dates';
import {
  createTeam,
  createUser,
  createWebsite,
  deleteTeam,
  deleteUser,
  deleteWebsite,
  uniqueName,
  uniqueSlug,
} from './helpers/entities';

test.describe('Shares', () => {
  test.describe.configure({ mode: 'serial' });

  let websiteId = '';
  let shareId = '';
  let slug = '';
  let websiteShareId = '';
  let gatedShareId = '';
  let gatedSlug = '';
  const extraWebsiteIds: string[] = [];

  test.beforeAll(async ({ admin }) => {
    websiteId = (await createWebsite(admin)).id;
  });

  test.afterAll(async ({ admin }) => {
    for (const id of [shareId, websiteShareId, gatedShareId]) {
      if (id) {
        await admin.del(`/api/share/id/${id}`);
      }
    }

    for (const id of [websiteId, ...extraWebsiteIds]) {
      if (id) {
        await deleteWebsite(admin, id);
      }
    }
  });

  test('POST /api/share creates a share for an entity', async ({ admin }) => {
    const name = uniqueName('share');
    slug = uniqueSlug('share');
    const response = await admin.post('/api/share', {
      entityId: websiteId,
      shareType: ENTITY_TYPE.website,
      name,
      slug,
      parameters: { overview: true },
    });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      id: expect.any(String),
      entityId: websiteId,
      shareType: ENTITY_TYPE.website,
      name,
      slug,
      parameters: { overview: true },
      createdAt: expect.any(String),
    });

    shareId = response.body.id;
  });

  test('POST /api/share generates a slug when omitted', async ({ admin }) => {
    const response = await admin.post('/api/share', {
      entityId: websiteId,
      shareType: ENTITY_TYPE.website,
      name: uniqueName('share'),
      parameters: {},
    });

    expect(response.status).toBe(200);
    expect(response.body.slug).toMatch(/^[A-Za-z0-9]{16}$/);

    await admin.del(`/api/share/id/${response.body.id}`);
  });

  test('POST /api/share validates the body and checks entity access', async ({
    admin,
    user,
    viewer,
    api,
  }) => {
    const missing = await admin.post('/api/share', { entityId: websiteId, name: 'x' });
    const badId = await admin.post('/api/share', {
      entityId: 'nope',
      shareType: ENTITY_TYPE.website,
      name: 'x',
      parameters: {},
    });
    // Non-admin callers cannot share an entity that does not exist (or is not theirs).
    const unknown = await user.post('/api/share', {
      entityId: UNKNOWN_UUID,
      shareType: ENTITY_TYPE.website,
      name: 'x',
      parameters: {},
    });
    const denied = await viewer.post('/api/share', {
      entityId: websiteId,
      shareType: ENTITY_TYPE.website,
      name: 'x',
      parameters: {},
    });
    const anonymous = await api.post('/api/share', {
      entityId: websiteId,
      shareType: ENTITY_TYPE.website,
      name: 'x',
      parameters: {},
    });

    expect(missing.status).toBe(400);
    expect(badId.status).toBe(400);
    expect(unknown.status).toBe(401);
    expect(denied.status).toBe(401);
    expect(anonymous.status).toBe(401);
  });

  test('GET /api/share/{slug} publicly resolves a share to a token', async ({ api, seed }) => {
    const response = await api.get(`/api/share/${slug}`);
    const seeded = await api.get(`/api/share/${seed.share.slug}`);
    const unknown = await api.get('/api/share/no-such-slug');

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      shareId,
      shareType: ENTITY_TYPE.website,
      websiteId,
      parameters: { overview: true },
      token: expect.any(String),
    });
    expect(seeded.status).toBe(200);
    expect(seeded.body).toMatchObject({ shareId: seed.share.id, websiteId: seed.website.id });
    expect(unknown.status).toBe(404);
  });

  test('GET /api/share/id/{shareId} returns a share', async ({ admin, viewer, api }) => {
    const response = await admin.get(`/api/share/id/${shareId}`);
    const denied = await viewer.get(`/api/share/id/${shareId}`);
    const anonymous = await api.get(`/api/share/id/${shareId}`);
    const unknown = await admin.get(`/api/share/id/${UNKNOWN_UUID}`);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ id: shareId, entityId: websiteId, slug });
    expect(denied.status).toBe(401);
    expect(anonymous.status).toBe(401);
    expect(unknown.status).toBe(404);
  });

  test('GET /api/share/id/{shareId} is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    const owned = await createWebsite(user);
    const team = await createWebsite(admin, { teamId: seed.team.id });
    const shareIds: string[] = [];

    try {
      for (const entityId of [owned.id, team.id]) {
        const created = await admin.post('/api/share', {
          entityId,
          shareType: ENTITY_TYPE.website,
          name: uniqueName('share'),
          parameters: {},
        });

        expect(created.status).toBe(200);
        shareIds.push(created.body.id);
      }

      const [ownedShareId, teamShareId] = shareIds;
      const owner = await user.get(`/api/share/id/${ownedShareId}`);
      const collaborator = await user.get(`/api/share/id/${teamShareId}`);
      const hostileOwned = await viewer.get(`/api/share/id/${ownedShareId}`);
      const hostileTeam = await viewer.get(`/api/share/id/${teamShareId}`);

      expect(owner.status).toBe(200);
      expect(owner.body).toMatchObject({ id: ownedShareId, entityId: owned.id });
      expect(collaborator.status).toBe(200);
      expect(collaborator.body).toMatchObject({ id: teamShareId, entityId: team.id });
      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
    } finally {
      for (const id of shareIds) {
        await admin.del(`/api/share/id/${id}`);
      }

      await deleteWebsite(admin, owned.id);
      await deleteWebsite(admin, team.id);
    }
  });

  test('POST /api/share/id/{shareId} updates a share', async ({ admin, viewer }) => {
    const name = uniqueName('renamed');
    slug = uniqueSlug('renamed');
    const response = await admin.post(`/api/share/id/${shareId}`, {
      name,
      slug,
      parameters: { overview: true, events: true },
    });
    const partial = await admin.post(`/api/share/id/${shareId}`, { name });
    const unknown = await admin.post(`/api/share/id/${UNKNOWN_UUID}`, {
      name,
      slug: uniqueSlug('x'),
      parameters: {},
    });
    const denied = await viewer.post(`/api/share/id/${shareId}`, {
      name,
      slug,
      parameters: {},
    });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      id: shareId,
      name,
      slug,
      parameters: { overview: true, events: true },
    });
    expect(partial.status).toBe(400);
    expect(unknown.status).toBe(404);
    expect(denied.status).toBe(401);
  });

  test('GET /api/websites/{websiteId}/shares lists website shares', async ({
    admin,
    viewer,
    share,
    seed,
  }) => {
    const response = await admin.get(`/api/websites/${websiteId}/shares`);
    const paged = await admin.get(`/api/websites/${websiteId}/shares`, {
      params: { page: 1, pageSize: 1 },
    });
    const denied = await viewer.get(`/api/websites/${websiteId}/shares`);
    const shared = await (await share()).get(`/api/websites/${seed.website.id}/shares`);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      data: expect.any(Array),
      count: expect.any(Number),
      page: 1,
      pageSize: expect.any(Number),
    });
    expect(response.body.data.map((s: any) => s.id)).toContain(shareId);
    expect(paged.status).toBe(200);
    expect(paged.body.data).toHaveLength(1);
    expect(paged.body.pageSize).toBe(1);
    expect(denied.status).toBe(401);
    expect(shared.status).toBe(401);
  });

  test('GET /api/websites/{websiteId}/shares is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // Admins bypass the view check, so the personal website belongs to a regular user.
    const owned = await createWebsite(user);
    const team = await createWebsite(admin, { teamId: seed.team.id });
    const shareIds: string[] = [];

    try {
      for (const id of [owned.id, team.id]) {
        const created = await admin.post(`/api/websites/${id}/shares`, {
          name: uniqueName('view-share'),
        });

        expect(created.status).toBe(200);
        shareIds.push(created.body.id);
      }

      const [ownedShareId, teamShareId] = shareIds;
      const owner = await user.get(`/api/websites/${owned.id}/shares`);
      const collaborator = await user.get(`/api/websites/${team.id}/shares`);
      const hostileOwned = await viewer.get(`/api/websites/${owned.id}/shares`);
      const hostileTeam = await viewer.get(`/api/websites/${team.id}/shares`);

      expect(owner.status).toBe(200);
      expect(owner.body.data.map((s: any) => s.id)).toContain(ownedShareId);
      expect(collaborator.status).toBe(200);
      expect(collaborator.body.data.map((s: any) => s.id)).toContain(teamShareId);
      expect(hostileOwned.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
    } finally {
      for (const id of shareIds) {
        await admin.del(`/api/share/id/${id}`);
      }

      await deleteWebsite(admin, owned.id);
      await deleteWebsite(admin, team.id);
    }
  });

  test('POST /api/websites/{websiteId}/shares creates a website share', async ({ admin, user }) => {
    const name = uniqueName('site-share');
    const response = await admin.post(`/api/websites/${websiteId}/shares`, { name });
    const invalid = await admin.post(`/api/websites/${websiteId}/shares`, {});
    const denied = await user.post(`/api/websites/${websiteId}/shares`, { name });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      entityId: websiteId,
      shareType: ENTITY_TYPE.website,
      name,
      slug: expect.any(String),
      parameters: {},
    });
    expect(response.body.slug).toHaveLength(16);
    expect(invalid.status).toBe(400);
    expect(denied.status).toBe(401);

    websiteShareId = response.body.id;
  });

  test('POST /api/websites/{websiteId}/shares is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // Admins bypass the update check, so the personal website belongs to a regular user.
    const owned = await createWebsite(user);
    extraWebsiteIds.push(owned.id);
    const team = await createWebsite(admin, { teamId: seed.team.id });
    extraWebsiteIds.push(team.id);
    const name = uniqueName('update-share');

    const hostileOwned = await viewer.post(`/api/websites/${owned.id}/shares`, { name });
    const hostileTeam = await viewer.post(`/api/websites/${team.id}/shares`, { name });
    const owner = await user.post(`/api/websites/${owned.id}/shares`, { name });
    const collaborator = await user.post(`/api/websites/${team.id}/shares`, { name });

    expect(hostileOwned.status).toBe(401);
    expect(hostileTeam.status).toBe(401);
    expect(owner.status).toBe(200);
    expect(owner.body).toMatchObject({ entityId: owned.id, name });
    expect(collaborator.status).toBe(200);
    expect(collaborator.body).toMatchObject({ entityId: team.id, name });

    for (const id of [owner.body.id, collaborator.body.id]) {
      expect((await admin.del(`/api/share/id/${id}`)).status).toBe(200);
    }
  });

  test('share parameters gate which sections a share token may access', async ({
    admin,
    api,
    share,
    seed,
  }) => {
    gatedSlug = uniqueSlug('gated');
    const created = await admin.post('/api/share', {
      entityId: seed.website.id,
      shareType: ENTITY_TYPE.website,
      name: uniqueName('gated'),
      slug: gatedSlug,
      parameters: { overview: true, events: false },
    });

    expect(created.status).toBe(200);
    gatedShareId = created.body.id;

    const resolved = await api.get(`/api/share/${gatedSlug}`);

    expect(resolved.status).toBe(200);
    expect(resolved.body).toMatchObject({
      shareId: gatedShareId,
      websiteId: seed.website.id,
      parameters: { overview: true, events: false },
    });

    const client = await share(gatedSlug);
    const allowed = await client.get(`/api/websites/${seed.website.id}/active`);
    const denied = await client.get(`/api/websites/${seed.website.id}/events`, {
      params: dateRange(seed),
    });

    expect(allowed.status).toBe(200);
    expect(denied.status).toBe(401);
  });

  test('DELETE /api/share/id/{shareId} deletes a share', async ({ admin, viewer, api }) => {
    const denied = await viewer.del(`/api/share/id/${shareId}`);
    const unknown = await admin.del(`/api/share/id/${UNKNOWN_UUID}`);
    const response = await admin.del(`/api/share/id/${shareId}`);
    const gone = await api.get(`/api/share/${slug}`);

    expect(denied.status).toBe(401);
    expect(unknown.status).toBe(404);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true });
    expect(gone.status).toBe(404);

    shareId = '';
  });

  test('DELETE /api/share/id/{shareId} is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // Admins bypass the delete check, so the personal website belongs to a regular user.
    const personal = await createWebsite(user);
    extraWebsiteIds.push(personal.id);
    const team = await createWebsite(admin, { teamId: seed.team.id });
    extraWebsiteIds.push(team.id);

    const owned = await user.post(`/api/websites/${personal.id}/shares`, {
      name: uniqueName('owned-share'),
    });
    const shared = await admin.post(`/api/websites/${team.id}/shares`, {
      name: uniqueName('team-share'),
    });
    expect(owned.status).toBe(200);
    expect(shared.status).toBe(200);

    const hostilePersonal = await viewer.del(`/api/share/id/${owned.body.id}`);
    const hostileTeam = await viewer.del(`/api/share/id/${shared.body.id}`);
    expect(hostilePersonal.status).toBe(401);
    expect(hostileTeam.status).toBe(401);

    // `viewer` is rejected on its role alone, so also try a regular user against
    // another identity's share to exercise the ownership check.
    const foreign = await admin.post(`/api/websites/${websiteId}/shares`, {
      name: uniqueName('foreign-share'),
    });
    expect(foreign.status).toBe(200);
    const hostileUser = await user.del(`/api/share/id/${foreign.body.id}`);
    expect(hostileUser.status).toBe(401);
    expect((await admin.del(`/api/share/id/${foreign.body.id}`)).status).toBe(200);

    // A 200 here also shows the denied calls left both shares in place.
    const owner = await user.del(`/api/share/id/${owned.body.id}`);
    const collaborator = await user.del(`/api/share/id/${shared.body.id}`);
    expect(owner.status).toBe(200);
    expect(collaborator.status).toBe(200);
  });

  test('DELETE /api/share/id/{shareId} denies a view-only user even with a team manager role', async ({
    admin,
    api,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    const website = await createWebsite(admin, { teamId: team.id });
    let viewOnlyShareId = '';

    try {
      const share = await admin.post(`/api/websites/${website.id}/shares`, {
        name: uniqueName('view-only-share'),
      });
      expect(share.status).toBe(200);
      viewOnlyShareId = share.body.id;

      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      const demoted = await admin.post(`/api/users/${created.id}`, { role: ROLES.viewOnly });
      expect(joined.status).toBe(200);
      expect(demoted.status).toBe(200);
      expect(demoted.body).toMatchObject({ id: created.id, role: ROLES.viewOnly });

      const viewOnly = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      const before = await admin.get(`/api/share/id/${viewOnlyShareId}`);
      const denied = await viewOnly.del(`/api/share/id/${viewOnlyShareId}`);
      const after = await admin.get(`/api/share/id/${viewOnlyShareId}`);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(denied.body).not.toEqual({ ok: true });
      // The share is unchanged.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (viewOnlyShareId) {
        await admin.del(`/api/share/id/${viewOnlyShareId}`);
      }

      await deleteWebsite(admin, website.id);
      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('DELETE /api/share/id/{shareId} denies a user removed from the team', async ({
    admin,
    api,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    const website = await createWebsite(admin, { teamId: team.id });
    let teamShareId = '';

    try {
      const share = await admin.post(`/api/websites/${website.id}/shares`, {
        name: uniqueName('removed-share'),
      });
      expect(share.status).toBe(200);
      teamShareId = share.body.id;

      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      const teamMember = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member, the same login can read the share.
      const asMember = await teamMember.get(`/api/share/id/${teamShareId}`);
      expect(asMember.status).toBe(200);
      expect(asMember.body).toMatchObject({ id: teamShareId, entityId: website.id });

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(`/api/share/id/${teamShareId}`);
      const denied = await teamMember.del(`/api/share/id/${teamShareId}`);
      const after = await admin.get(`/api/share/id/${teamShareId}`);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(denied.body).not.toEqual({ ok: true });
      // The share is unchanged.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (teamShareId) {
        await admin.del(`/api/share/id/${teamShareId}`);
      }

      await deleteWebsite(admin, website.id);
      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('GET /api/share/id/{shareId} denies a user removed from the team', async ({
    admin,
    api,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    const website = await createWebsite(admin, { teamId: team.id });
    let teamShareId = '';

    try {
      const share = await admin.post(`/api/websites/${website.id}/shares`, {
        name: uniqueName('removed-share'),
      });
      expect(share.status).toBe(200);
      teamShareId = share.body.id;

      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      const teamMember = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member, the same login can read the share.
      const asMember = await teamMember.get(`/api/share/id/${teamShareId}`);
      expect(asMember.status).toBe(200);
      expect(asMember.body).toMatchObject({ id: teamShareId, entityId: website.id });

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(`/api/share/id/${teamShareId}`);
      const denied = await teamMember.get(`/api/share/id/${teamShareId}`);
      const write = await teamMember.post(`/api/share/id/${teamShareId}`, {
        name: uniqueName('removed-write'),
        slug: uniqueSlug('removed'),
        parameters: {},
      });
      const after = await admin.get(`/api/share/id/${teamShareId}`);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(denied.body).not.toMatchObject({ id: teamShareId });
      expect(write.status).toBe(401);
      // The share is unchanged.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (teamShareId) {
        await admin.del(`/api/share/id/${teamShareId}`);
      }

      await deleteWebsite(admin, website.id);
      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('POST /api/share/id/{shareId} denies a view-only user even with a team manager role', async ({
    admin,
    api,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    const website = await createWebsite(admin, { teamId: team.id });
    let viewOnlyShareId = '';

    try {
      const share = await admin.post(`/api/websites/${website.id}/shares`, {
        name: uniqueName('view-only-share'),
      });
      expect(share.status).toBe(200);
      viewOnlyShareId = share.body.id;

      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      const demoted = await admin.post(`/api/users/${created.id}`, { role: ROLES.viewOnly });

      expect(joined.status).toBe(200);
      expect(demoted.status).toBe(200);
      expect(demoted.body).toMatchObject({ id: created.id, role: ROLES.viewOnly });

      const viewOnly = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      const before = await admin.get(`/api/share/id/${viewOnlyShareId}`);
      const denied = await viewOnly.post(`/api/share/id/${viewOnlyShareId}`, {
        name: uniqueName('hijacked'),
        slug: uniqueSlug('hijacked'),
        parameters: { overview: true },
      });
      const after = await admin.get(`/api/share/id/${viewOnlyShareId}`);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      // The share is unchanged.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (viewOnlyShareId) {
        await admin.del(`/api/share/id/${viewOnlyShareId}`);
      }

      await deleteWebsite(admin, website.id);
      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('POST /api/share/id/{shareId} denies a user removed from the team', async ({
    admin,
    api,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    const website = await createWebsite(admin, { teamId: team.id });
    let teamShareId = '';

    try {
      const share = await admin.post(`/api/websites/${website.id}/shares`, {
        name: uniqueName('removed-share'),
      });
      expect(share.status).toBe(200);
      teamShareId = share.body.id;

      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      expect(joined.status).toBe(200);

      const teamMember = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member, the same login can update the share.
      const memberName = uniqueName('member-update');
      const asMember = await teamMember.post(`/api/share/id/${teamShareId}`, {
        name: memberName,
        slug: uniqueSlug('member'),
        parameters: { overview: true },
      });
      expect(asMember.status).toBe(200);
      expect(asMember.body).toMatchObject({ id: teamShareId, name: memberName });

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const before = await admin.get(`/api/share/id/${teamShareId}`);
      const denied = await teamMember.post(`/api/share/id/${teamShareId}`, {
        name: uniqueName('removed-write'),
        slug: uniqueSlug('removed'),
        parameters: {},
      });
      const after = await admin.get(`/api/share/id/${teamShareId}`);

      expect(before.status).toBe(200);
      expect(before.body).toMatchObject({ id: teamShareId, name: memberName });
      expect(denied.status).toBe(401);
      // The share is unchanged.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      if (teamShareId) {
        await admin.del(`/api/share/id/${teamShareId}`);
      }

      await deleteWebsite(admin, website.id);
      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('POST /api/websites/{websiteId}/shares denies a view-only user even with a team manager role', async ({
    admin,
    api,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);
    const website = await createWebsite(admin, { teamId: team.id });

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      const demoted = await admin.post(`/api/users/${created.id}`, { role: ROLES.viewOnly });

      expect(joined.status).toBe(200);
      expect(demoted.status).toBe(200);
      expect(demoted.body).toMatchObject({ id: created.id, role: ROLES.viewOnly });

      const viewOnly = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      const before = await admin.get(`/api/websites/${website.id}/shares`);
      const denied = await viewOnly.post(`/api/websites/${website.id}/shares`, {
        name: uniqueName('view-only-share'),
      });
      const after = await admin.get(`/api/websites/${website.id}/shares`);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      // No share was created: the website's share list is unchanged.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      await deleteWebsite(admin, website.id);
      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });
});
