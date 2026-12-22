import { expect, test } from './fixtures';
import { login } from './helpers/auth';
import { ROLES, UNKNOWN_UUID } from './helpers/constants';
import {
  createLink,
  createPixel,
  createTeam,
  createUser,
  createWebsite,
  deleteLink,
  deletePixel,
  deleteTeam,
  deleteUser,
  deleteWebsite,
  uniqueDomain,
  uniqueName,
} from './helpers/entities';

test.describe('Teams', () => {
  test.describe.configure({ mode: 'serial' });

  let teamId = '';
  let accessCode = '';

  test.afterAll(async ({ admin }) => {
    if (teamId) {
      await admin.del(`/api/teams/${teamId}`);
    }
  });

  test('POST /api/teams creates a team owned by the caller', async ({ admin, seed }) => {
    const name = uniqueName('team');
    const response = await admin.post('/api/teams', { name });

    expect(response.status).toBe(200);
    expect(response.body[0]).toMatchObject({ name });
    expect(response.body[1]).toMatchObject({ userId: seed.admin.id, role: 'team-owner' });

    teamId = response.body[0].id;
  });

  test('POST /api/teams validates the body and requires authentication', async ({ admin, api }) => {
    const tooLong = await admin.post('/api/teams', { name: 'x'.repeat(51) });
    const anonymous = await api.post('/api/teams', { name: 'x' });

    expect(tooLong.status).toBe(400);
    expect(anonymous.status).toBe(401);
  });

  test('GET /api/teams lists the caller teams', async ({ admin, viewer }) => {
    const response = await admin.get('/api/teams');
    const none = await viewer.get('/api/teams');

    expect(response.status).toBe(200);
    expect(response.body.data.map((t: any) => t.id)).toContain(teamId);
    expect(none.status).toBe(200);
    expect(none.body.data.map((t: any) => t.id)).not.toContain(teamId);
  });

  test('GET /api/teams/{teamId} returns the team', async ({ admin, viewer }) => {
    const response = await admin.get(`/api/teams/${teamId}`);
    const denied = await viewer.get(`/api/teams/${teamId}`);
    const unknown = await admin.get(`/api/teams/${UNKNOWN_UUID}`);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ id: teamId, accessCode: expect.any(String) });
    expect(denied.status).toBe(401);
    expect(unknown.status).toBe(404);

    accessCode = response.body.accessCode;
  });

  test('GET /api/teams/{teamId} allows the owner and members and denies outsiders', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // The seeded team is owned by admin, has user as a member and excludes viewer.
    const owner = await admin.get(`/api/teams/${seed.team.id}`);
    const collaborator = await user.get(`/api/teams/${seed.team.id}`);
    const hostile = await viewer.get(`/api/teams/${seed.team.id}`);

    expect(owner.status).toBe(200);
    expect(owner.body).toMatchObject({ id: seed.team.id });
    expect(collaborator.status).toBe(200);
    expect(collaborator.body).toMatchObject({ id: seed.team.id });
    expect(hostile.status).toBe(401);
  });

  test('POST /api/teams/{teamId} updates the team', async ({ admin, user }) => {
    const name = uniqueName('renamed');
    const newCode = `team_${uniqueName('code')}`;
    const response = await admin.post(`/api/teams/${teamId}`, { name, accessCode: newCode });
    const denied = await user.post(`/api/teams/${teamId}`, { name });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ id: teamId, name, accessCode: newCode });
    expect(denied.status).toBe(401);

    accessCode = newCode;
  });

  test('POST /api/teams/{teamId} denies team members and unrelated users', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    const team = await createTeam(admin);

    try {
      const added = await admin.post(`/api/teams/${team.id}/users`, {
        userId: seed.user.id,
        role: 'team-member',
      });
      expect(added.status).toBe(200);

      const hostile = await viewer.post(`/api/teams/${team.id}`, { name: uniqueName('hostile') });
      const collaborator = await user.post(`/api/teams/${team.id}`, {
        name: uniqueName('collaborator'),
      });
      const unchanged = await admin.get(`/api/teams/${team.id}`);
      const name = uniqueName('owner');
      const owner = await admin.post(`/api/teams/${team.id}`, { name });

      expect(hostile.status).toBe(401);
      expect(collaborator.status).toBe(401);
      expect(unchanged.body).toMatchObject({ name: team.name });
      expect(owner.status).toBe(200);
      expect(owner.body).toMatchObject({ id: team.id, name });
    } finally {
      await deleteTeam(admin, team.id);
    }
  });

  test('POST /api/teams/join adds the caller to a team', async ({ viewer, seed }) => {
    const response = await viewer.post('/api/teams/join', { accessCode });
    const again = await viewer.post('/api/teams/join', { accessCode });
    const unknown = await viewer.post('/api/teams/join', { accessCode: 'team_nope' });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ teamId, userId: seed.viewer.id, role: 'team-member' });
    expect(again.status).toBe(400);
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe('team-not-found');
  });

  test('GET /api/teams/{teamId}/users lists the members', async ({ admin, viewer, user }) => {
    const response = await admin.get(`/api/teams/${teamId}/users`);
    const member = await viewer.get(`/api/teams/${teamId}/users`);
    const denied = await user.get(`/api/teams/${teamId}/users`);

    expect(response.status).toBe(200);
    expect(response.body.data).toHaveLength(2);
    expect(response.body.data[0]).toMatchObject({
      teamId,
      user: { id: expect.any(String), username: expect.any(String) },
    });
    expect(member.status).toBe(200);
    expect(denied.status).toBe(401);
  });

  test('GET /api/teams/{teamId}/users/{userId} returns a member', async ({
    admin,
    viewer,
    seed,
  }) => {
    const response = await admin.get(`/api/teams/${teamId}/users/${seed.viewer.id}`);
    const denied = await viewer.get(`/api/teams/${teamId}/users/${seed.viewer.id}`);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ teamId, userId: seed.viewer.id, role: 'team-member' });
    // Members that are not owners/managers cannot inspect memberships.
    expect(denied.status).toBe(401);
  });

  test('POST /api/teams/{teamId}/users/{userId} updates a member role', async ({
    admin,
    viewer,
    seed,
  }) => {
    const response = await admin.post(`/api/teams/${teamId}/users/${seed.viewer.id}`, {
      role: 'team-view-only',
    });
    const notMember = await admin.post(`/api/teams/${teamId}/users/${seed.user.id}`, {
      role: 'team-member',
    });
    const denied = await viewer.post(`/api/teams/${teamId}/users/${seed.viewer.id}`, {
      role: 'team-manager',
    });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ userId: seed.viewer.id, role: 'team-view-only' });
    expect(notMember.status).toBe(400);
    expect(denied.status).toBe(401);
  });

  test('POST /api/teams/{teamId}/users/{userId} is denied to members and outsiders', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    const team = await createTeam(admin);

    try {
      const added = await admin.post(`/api/teams/${team.id}/users`, {
        userId: seed.user.id,
        role: 'team-member',
      });
      expect(added.status).toBe(200);

      const path = `/api/teams/${team.id}/users/${seed.user.id}`;
      const hostile = await viewer.post(path, { role: 'team-manager' });
      const collaborator = await user.post(path, { role: 'team-manager' });
      const unchanged = await admin.get(path);
      const owner = await admin.post(path, { role: 'team-view-only' });

      expect(hostile.status).toBe(401);
      expect(collaborator.status).toBe(401);
      expect(unchanged.body).toMatchObject({ userId: seed.user.id, role: 'team-member' });
      expect(owner.status).toBe(200);
      expect(owner.body).toMatchObject({ userId: seed.user.id, role: 'team-view-only' });
    } finally {
      await deleteTeam(admin, team.id);
    }
  });

  test('DELETE /api/teams/{teamId}/users/{userId} removes a member', async ({ admin, seed }) => {
    const response = await admin.del(`/api/teams/${teamId}/users/${seed.viewer.id}`);
    const again = await admin.del(`/api/teams/${teamId}/users/${seed.viewer.id}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true });
    expect(again.status).toBe(400);
  });

  test('POST /api/teams/{teamId}/users adds a member', async ({ admin, user, seed }) => {
    const response = await admin.post(`/api/teams/${teamId}/users`, {
      userId: seed.user.id,
      role: 'team-member',
    });
    const again = await admin.post(`/api/teams/${teamId}/users`, {
      userId: seed.user.id,
      role: 'team-member',
    });
    const badRole = await admin.post(`/api/teams/${teamId}/users`, {
      userId: seed.viewer.id,
      role: 'team-owner',
    });
    const denied = await user.post(`/api/teams/${teamId}/users`, {
      userId: seed.viewer.id,
      role: 'team-member',
    });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ userId: seed.user.id, role: 'team-member' });
    expect(again.status).toBe(400);
    expect(badRole.status).toBe(400);
    expect(denied.status).toBe(401);
  });

  test('GET /api/teams/{teamId}/websites|boards|links|pixels list team resources', async ({
    admin,
    user,
    viewer,
  }) => {
    const website = await createWebsite(admin, { teamId, domain: uniqueDomain() });

    try {
      const websites = await user.get(`/api/teams/${teamId}/websites`);
      const boards = await admin.get(`/api/teams/${teamId}/boards`);
      const links = await admin.get(`/api/teams/${teamId}/links`);
      const pixels = await admin.get(`/api/teams/${teamId}/pixels`);
      const denied = await viewer.get(`/api/teams/${teamId}/websites`);

      expect(websites.status).toBe(200);
      expect(websites.body.data.map((w: any) => w.id)).toContain(website.id);

      for (const response of [boards, links, pixels]) {
        expect(response.status).toBe(200);
        expect(Array.isArray(response.body.data)).toBe(true);
      }

      expect(denied.status).toBe(401);
    } finally {
      await deleteWebsite(admin, website.id);
    }
  });

  test('GET /api/teams/{teamId}/boards is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // Admins bypass the view check, so the owned team belongs to a regular user.
    const owned = await user.post('/api/teams', { name: uniqueName('owned-team') });

    expect(owned.status).toBe(200);

    const ownedId = owned.body[0].id;

    try {
      const owner = await user.get(`/api/teams/${ownedId}/boards`);
      const collaborator = await user.get(`/api/teams/${seed.team.id}/boards`);
      const hostileOwned = await viewer.get(`/api/teams/${ownedId}/boards`);
      const hostileSeeded = await viewer.get(`/api/teams/${seed.team.id}/boards`);

      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
      expect(hostileOwned.status).toBe(401);
      expect(hostileSeeded.status).toBe(401);
    } finally {
      await admin.del(`/api/teams/${ownedId}`);
    }
  });

  test('DELETE /api/teams/{teamId} deletes the team', async ({ admin, user }) => {
    const denied = await user.del(`/api/teams/${teamId}`);
    const response = await admin.del(`/api/teams/${teamId}`);

    expect(denied.status).toBe(401);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true });

    teamId = '';
  });

  test('DELETE /api/teams/{teamId} is allowed for the owner only', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    const team = await createTeam(admin);

    try {
      const member = await admin.post(`/api/teams/${team.id}/users`, {
        userId: seed.user.id,
        role: 'team-member',
      });
      expect(member.status).toBe(200);

      const hostile = await viewer.del(`/api/teams/${team.id}`);
      const collaborator = await user.del(`/api/teams/${team.id}`);
      const survived = await admin.get(`/api/teams/${team.id}`);

      expect(hostile.status).toBe(401);
      expect(collaborator.status).toBe(401);
      expect(survived.status).toBe(200);

      const owner = await admin.del(`/api/teams/${team.id}`);

      expect(owner.status).toBe(200);
    } finally {
      await deleteTeam(admin, team.id);
    }
  });

  test('DELETE /api/teams/{teamId} denies a view-only user even with a team manager role', async ({
    admin,
    api,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);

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

      const before = await admin.get(`/api/teams/${team.id}`);
      const denied = await viewOnly.del(`/api/teams/${team.id}`);
      const after = await admin.get(`/api/teams/${team.id}`);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(denied.body).not.toEqual({ ok: true });
      // The team is unchanged.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('POST /api/teams/{teamId} denies a view-only user even with a team manager role', async ({
    admin,
    api,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);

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

      const before = await admin.get(`/api/teams/${team.id}`);
      const denied = await viewOnly.post(`/api/teams/${team.id}`, {
        name: uniqueName('view-only'),
        accessCode: `team_${uniqueName('code')}`,
      });
      const after = await admin.get(`/api/teams/${team.id}`);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      expect(denied.body).not.toMatchObject({ id: team.id });
      // The team is unchanged.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('POST /api/teams/{teamId}/users/{userId} denies a view-only user even with a team manager role', async ({
    admin,
    api,
    seed,
  }) => {
    const created = await createUser(admin);
    const team = await createTeam(admin);

    try {
      const joined = await admin.post(`/api/teams/${team.id}/users`, {
        userId: created.id,
        role: ROLES.teamManager,
      });
      const member = await admin.post(`/api/teams/${team.id}/users`, {
        userId: seed.user.id,
        role: ROLES.teamMember,
      });
      const demoted = await admin.post(`/api/users/${created.id}`, { role: ROLES.viewOnly });

      expect(joined.status).toBe(200);
      expect(member.status).toBe(200);
      expect(demoted.status).toBe(200);
      expect(demoted.body).toMatchObject({ id: created.id, role: ROLES.viewOnly });

      const viewOnly = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      const path = `/api/teams/${team.id}/users/${seed.user.id}`;
      const before = await admin.get(path);
      const denied = await viewOnly.post(path, { role: ROLES.teamManager });
      const after = await admin.get(path);

      expect(before.status).toBe(200);
      expect(before.body).toMatchObject({ userId: seed.user.id, role: ROLES.teamMember });
      expect(denied.status).toBe(401);
      expect(JSON.stringify(denied.body ?? null)).not.toContain(ROLES.teamManager);
      // The team member is unchanged.
      expect(after.status).toBe(200);
      expect(after.body).toEqual(before.body);
    } finally {
      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });
});

test('GET /api/teams/{teamId}/users is limited to the owner and team members', async ({
  user,
  viewer,
  seed,
}) => {
  // Admins bypass the view check, so the owned team belongs to a regular user.
  const owned = await createTeam(user);

  try {
    const owner = await user.get(`/api/teams/${owned.id}/users`);
    const collaborator = await user.get(`/api/teams/${seed.team.id}/users`);
    const hostileOwned = await viewer.get(`/api/teams/${owned.id}/users`);
    const hostileSeeded = await viewer.get(`/api/teams/${seed.team.id}/users`);

    expect(owner.status).toBe(200);
    expect(owner.body.data.map((m: any) => m.userId)).toContain(seed.user.id);
    expect(collaborator.status).toBe(200);
    expect(collaborator.body.data.map((m: any) => m.userId)).toContain(seed.user.id);
    expect(hostileOwned.status).toBe(401);
    expect(hostileSeeded.status).toBe(401);
  } finally {
    await deleteTeam(user, owned.id);
  }
});

test('GET /api/teams/{teamId}/links is limited to the owner and team members', async ({
  user,
  viewer,
  seed,
}) => {
  // Admins bypass the view check, so the owned team belongs to a regular user.
  const owned = await createTeam(user);

  try {
    const owner = await user.get(`/api/teams/${owned.id}/links`);
    // `user` is only a team member of the seeded team.
    const collaborator = await user.get(`/api/teams/${seed.team.id}/links`);
    const hostileOwned = await viewer.get(`/api/teams/${owned.id}/links`);
    const hostileSeeded = await viewer.get(`/api/teams/${seed.team.id}/links`);

    expect(owner.status).toBe(200);
    expect(collaborator.status).toBe(200);
    expect(hostileOwned.status).toBe(401);
    expect(hostileSeeded.status).toBe(401);
  } finally {
    await deleteTeam(user, owned.id);
  }
});

test('GET /api/teams/{teamId}/pixels is limited to the owner and team members', async ({
  user,
  viewer,
  seed,
}) => {
  // Admins bypass the view check, so the owned team belongs to a regular user.
  const owned = await createTeam(user);

  try {
    const owner = await user.get(`/api/teams/${owned.id}/pixels`);
    // `user` is only a team member of the seeded team.
    const collaborator = await user.get(`/api/teams/${seed.team.id}/pixels`);
    const hostileOwned = await viewer.get(`/api/teams/${owned.id}/pixels`);
    const hostileSeeded = await viewer.get(`/api/teams/${seed.team.id}/pixels`);

    expect(owner.status).toBe(200);
    expect(collaborator.status).toBe(200);
    expect(hostileOwned.status).toBe(401);
    expect(hostileSeeded.status).toBe(401);
  } finally {
    await deleteTeam(user, owned.id);
  }
});

test('GET /api/teams/{teamId}/websites is limited to the owner and team members', async ({
  user,
  viewer,
  seed,
}) => {
  // Admins bypass the view check, so the owned team belongs to a regular user.
  const owned = await createTeam(user);

  try {
    const owner = await user.get(`/api/teams/${owned.id}/websites`);
    // `user` is only a team member of the seeded team.
    const collaborator = await user.get(`/api/teams/${seed.team.id}/websites`);
    const hostileOwned = await viewer.get(`/api/teams/${owned.id}/websites`);
    const hostileSeeded = await viewer.get(`/api/teams/${seed.team.id}/websites`);

    expect(owner.status).toBe(200);
    expect(collaborator.status).toBe(200);
    expect(hostileOwned.status).toBe(401);
    expect(hostileSeeded.status).toBe(401);
  } finally {
    await deleteTeam(user, owned.id);
  }
});

test('GET /api/teams/{teamId}/users/{userId} is limited to the team owner', async ({
  user,
  viewer,
  seed,
}) => {
  // A non-admin owner, so access comes from the team role rather than the admin bypass.
  const team = await createTeam(user);

  try {
    const owner = await user.get(`/api/teams/${team.id}/users/${seed.user.id}`);
    const hostile = await viewer.get(`/api/teams/${team.id}/users/${seed.user.id}`);
    // `user` is only a team member of the seeded team.
    const collaborator = await user.get(`/api/teams/${seed.team.id}/users/${seed.admin.id}`);

    expect(owner.status).toBe(200);
    expect(owner.body).toMatchObject({ teamId: team.id, userId: seed.user.id, role: 'team-owner' });
    expect(hostile.status).toBe(401);
    expect(collaborator.status).toBe(401);
  } finally {
    await deleteTeam(user, team.id);
  }
});

test('POST /api/teams/{teamId}/users is limited to the team owner', async ({
  admin,
  user,
  viewer,
  seed,
}) => {
  // Admins bypass the update check, so `user` owns one team and only joins the admin's.
  const owned = await createTeam(user);
  const other = await createTeam(admin);

  try {
    const ownedPath = `/api/teams/${owned.id}/users`;
    const otherPath = `/api/teams/${other.id}/users`;
    const body = { userId: seed.viewer.id, role: 'team-member' };

    // `viewer` is view-only everywhere; this also covers an outsider who can write.
    const outsider = await user.post(otherPath, body);
    const joined = await admin.post(otherPath, { userId: seed.user.id, role: 'team-member' });
    const hostile = await viewer.post(ownedPath, body);
    const collaborator = await user.post(otherPath, body);
    // Succeeding here also shows that the hostile request added nobody.
    const owner = await user.post(ownedPath, body);

    expect(joined.status).toBe(200);
    expect(outsider.status).toBe(401);
    expect(hostile.status).toBe(401);
    expect(collaborator.status).toBe(401);
    expect(owner.status).toBe(200);
    expect(owner.body).toMatchObject({ teamId: owned.id, userId: seed.viewer.id });
  } finally {
    await deleteTeam(user, owned.id);
    await deleteTeam(admin, other.id);
  }
});

test('GET /api/teams/{teamId}/users/{userId} rejects a parent swap and returns nothing of the owner team member', async ({
  admin,
  user,
  viewer,
  seed,
}) => {
  // `viewer` is view-only and cannot create teams, so the admin creates its own team.
  const ownerTeam = await createTeam(user);
  const hostileTeam = await createTeam(admin, { ownerId: seed.viewer.id });

  try {
    const joined = await user.post(`/api/teams/${ownerTeam.id}/users`, {
      userId: seed.admin.id,
      role: 'team-member',
    });
    // The hostile caller's own teamId with a member that only belongs to the owner's team.
    const swapped = await viewer.get(`/api/teams/${hostileTeam.id}/users/${seed.admin.id}`);
    const member = await user.get(`/api/teams/${ownerTeam.id}/users/${seed.admin.id}`);

    expect(joined.status).toBe(200);
    expect([200, 401, 404]).toContain(swapped.status);
    // Nothing of the owner's team member is returned, whatever the status.
    const leaked = JSON.stringify(swapped.body ?? null);
    expect(leaked).not.toContain(ownerTeam.id);
    expect(leaked).not.toContain('team-member');
    // The owner's member is unchanged.
    expect(member.status).toBe(200);
    expect(member.body).toMatchObject({
      teamId: ownerTeam.id,
      userId: seed.admin.id,
      role: 'team-member',
    });
  } finally {
    await deleteTeam(admin, hostileTeam.id);
    await deleteTeam(user, ownerTeam.id);
  }
});

test('POST /api/teams/{teamId}/users/{userId} rejects a parent swap and keeps the owner team member', async ({
  admin,
  user,
  viewer,
  seed,
}) => {
  // `viewer` is view-only and cannot create teams, so the admin creates its own team.
  const ownerTeam = await createTeam(user);
  const hostileTeam = await createTeam(admin, { ownerId: seed.viewer.id });

  try {
    const joined = await user.post(`/api/teams/${ownerTeam.id}/users`, {
      userId: seed.admin.id,
      role: 'team-member',
    });
    // The hostile caller's own teamId with a member that only belongs to the owner's team.
    const swapped = await viewer.post(`/api/teams/${hostileTeam.id}/users/${seed.admin.id}`, {
      role: 'team-manager',
    });
    const member = await user.get(`/api/teams/${ownerTeam.id}/users/${seed.admin.id}`);

    expect(joined.status).toBe(200);
    expect([400, 401, 404]).toContain(swapped.status);
    expect(JSON.stringify(swapped.body ?? null)).not.toContain('team-manager');
    // The owner's member keeps its original role.
    expect(member.status).toBe(200);
    expect(member.body).toMatchObject({
      teamId: ownerTeam.id,
      userId: seed.admin.id,
      role: 'team-member',
    });
  } finally {
    await deleteTeam(admin, hostileTeam.id);
    await deleteTeam(user, ownerTeam.id);
  }
});

test('POST /api/teams/{teamId}/users/{userId} rejects a parent swap from an attacker who owns the parent team and keeps the owner team member', async ({
  admin,
  api,
  user,
  seed,
}) => {
  // An ordinary (non view-only) user that really owns the team it sends.
  const created = await createUser(admin);
  const attacker = api.bearer(
    await login(api, { username: created.username, password: created.password }),
  );
  const ownerTeam = await createTeam(user);
  const attackerTeam = await createTeam(attacker);

  try {
    const joined = await user.post(`/api/teams/${ownerTeam.id}/users`, {
      userId: seed.admin.id,
      role: ROLES.teamMember,
    });
    // The attacker has write access to its own team: it can add and update a member there.
    const added = await attacker.post(`/api/teams/${attackerTeam.id}/users`, {
      userId: seed.user.id,
      role: ROLES.teamMember,
    });
    const own = await attacker.post(`/api/teams/${attackerTeam.id}/users/${seed.user.id}`, {
      role: ROLES.teamMember,
    });
    // The attacker's own teamId with a member that only belongs to the owner's team.
    const swapped = await attacker.post(`/api/teams/${attackerTeam.id}/users/${seed.admin.id}`, {
      role: ROLES.teamManager,
    });
    const member = await user.get(`/api/teams/${ownerTeam.id}/users/${seed.admin.id}`);

    expect(attackerTeam.teamUser).toMatchObject({ userId: created.id, role: ROLES.teamOwner });
    expect(joined.status).toBe(200);
    expect(added.status).toBe(200);
    expect(own.status).toBe(200);
    expect([400, 401, 404]).toContain(swapped.status);
    expect(JSON.stringify(swapped.body ?? null)).not.toContain(ROLES.teamManager);
    // The owner's member keeps its original role.
    expect(member.status).toBe(200);
    expect(member.body).toMatchObject({
      teamId: ownerTeam.id,
      userId: seed.admin.id,
      role: ROLES.teamMember,
    });
  } finally {
    await deleteTeam(attacker, attackerTeam.id);
    await deleteTeam(user, ownerTeam.id);
    await deleteUser(admin, created.id);
  }
});

test('DELETE /api/teams/{teamId}/users/{userId} is limited to the team owner', async ({
  user,
  viewer,
  seed,
}) => {
  // A non-admin owner, so access comes from the team role rather than the admin bypass.
  const team = await createTeam(user);

  try {
    const path = `/api/teams/${team.id}/users/${seed.admin.id}`;
    const joined = await user.post(`/api/teams/${team.id}/users`, {
      userId: seed.admin.id,
      role: 'team-member',
    });
    const hostile = await viewer.del(path);
    // Succeeding here also shows that the hostile request removed nobody.
    const owner = await user.del(path);

    expect(joined.status).toBe(200);
    expect(hostile.status).toBe(401);
    expect(owner.status).toBe(200);
    expect(owner.body).toEqual({ ok: true });
  } finally {
    await deleteTeam(user, team.id);
  }
});

test('DELETE /api/teams/{teamId}/users/{userId} rejects a parent swap and keeps the owner team member', async ({
  admin,
  user,
  viewer,
  seed,
}) => {
  // `viewer` is view-only and cannot create teams, so the admin creates its own team.
  const ownerTeam = await createTeam(user);
  const hostileTeam = await createTeam(admin, { ownerId: seed.viewer.id });

  try {
    const joined = await user.post(`/api/teams/${ownerTeam.id}/users`, {
      userId: seed.admin.id,
      role: 'team-member',
    });
    // The hostile caller's own teamId with a member that only belongs to the owner's team.
    const swapped = await viewer.del(`/api/teams/${hostileTeam.id}/users/${seed.admin.id}`);
    const member = await user.get(`/api/teams/${ownerTeam.id}/users/${seed.admin.id}`);

    expect(joined.status).toBe(200);
    expect([400, 401, 404]).toContain(swapped.status);
    expect(swapped.body).not.toEqual({ ok: true });
    // The owner's member is unchanged.
    expect(member.status).toBe(200);
    expect(member.body).toMatchObject({
      teamId: ownerTeam.id,
      userId: seed.admin.id,
      role: 'team-member',
    });
  } finally {
    await deleteTeam(admin, hostileTeam.id);
    await deleteTeam(user, ownerTeam.id);
  }
});

test('DELETE /api/teams/{teamId}/users/{userId} rejects a parent swap from an attacker who owns the parent team and keeps the owner team member', async ({
  admin,
  api,
  user,
  seed,
}) => {
  // An ordinary (non view-only) user that really owns the team it sends.
  const created = await createUser(admin);
  const attacker = api.bearer(
    await login(api, { username: created.username, password: created.password }),
  );
  const ownerTeam = await createTeam(user);
  const attackerTeam = await createTeam(attacker);

  try {
    const joined = await user.post(`/api/teams/${ownerTeam.id}/users`, {
      userId: seed.admin.id,
      role: ROLES.teamMember,
    });
    // The attacker has write access to its own team.
    const own = await attacker.post(`/api/teams/${attackerTeam.id}`, { name: attackerTeam.name });
    // The attacker's own teamId with a member that only belongs to the owner's team.
    const swapped = await attacker.del(`/api/teams/${attackerTeam.id}/users/${seed.admin.id}`);
    const member = await user.get(`/api/teams/${ownerTeam.id}/users/${seed.admin.id}`);

    expect(attackerTeam.teamUser).toMatchObject({ userId: created.id, role: ROLES.teamOwner });
    expect(own.status).toBe(200);
    expect(joined.status).toBe(200);
    expect([400, 401, 404]).toContain(swapped.status);
    expect(swapped.body).not.toEqual({ ok: true });
    // The owner's member is unchanged.
    expect(member.status).toBe(200);
    expect(member.body).toMatchObject({
      teamId: ownerTeam.id,
      userId: seed.admin.id,
      role: ROLES.teamMember,
    });
  } finally {
    await deleteTeam(attacker, attackerTeam.id);
    await deleteTeam(user, ownerTeam.id);
    await deleteUser(admin, created.id);
  }
});

test('GET /api/teams/{teamId}/users/{userId} rejects a parent swap from an attacker who owns the parent team and returns nothing of the owner team member', async ({
  admin,
  api,
  user,
  seed,
}) => {
  // An ordinary (non view-only) user that really owns the team it sends.
  const created = await createUser(admin);
  const attacker = api.bearer(
    await login(api, { username: created.username, password: created.password }),
  );
  const ownerTeam = await createTeam(user);
  const attackerTeam = await createTeam(attacker);

  try {
    const joined = await user.post(`/api/teams/${ownerTeam.id}/users`, {
      userId: seed.admin.id,
      role: ROLES.teamMember,
    });
    // The attacker can read its own team member.
    const own = await attacker.get(`/api/teams/${attackerTeam.id}/users/${created.id}`);
    // The attacker's own teamId with a member that only belongs to the owner's team.
    const swapped = await attacker.get(`/api/teams/${attackerTeam.id}/users/${seed.admin.id}`);
    const member = await user.get(`/api/teams/${ownerTeam.id}/users/${seed.admin.id}`);

    expect(attackerTeam.teamUser).toMatchObject({ userId: created.id, role: ROLES.teamOwner });
    expect(own.status).toBe(200);
    expect(own.body).toMatchObject({ teamId: attackerTeam.id, userId: created.id });
    expect(joined.status).toBe(200);
    expect([200, 401, 404]).toContain(swapped.status);
    // Nothing of the owner's team member is returned, whatever the status.
    const leaked = JSON.stringify(swapped.body ?? null);
    expect(leaked).not.toContain(ownerTeam.id);
    expect(leaked).not.toContain(ROLES.teamMember);
    // The owner's member is unchanged.
    expect(member.status).toBe(200);
    expect(member.body).toMatchObject({
      teamId: ownerTeam.id,
      userId: seed.admin.id,
      role: ROLES.teamMember,
    });
  } finally {
    await deleteTeam(attacker, attackerTeam.id);
    await deleteTeam(user, ownerTeam.id);
    await deleteUser(admin, created.id);
  }
});

test('DELETE /api/teams/{teamId} denies a manager that was removed from the team and keeps the team', async ({
  admin,
  api,
}) => {
  const created = await createUser(admin);
  const team = await createTeam(admin);

  try {
    const joined = await admin.post(`/api/teams/${team.id}/users`, {
      userId: created.id,
      role: ROLES.teamManager,
    });
    const exMember = api.bearer(
      await login(api, { username: created.username, password: created.password }),
    );

    // While still a member the same login can read the team.
    const asMember = await exMember.get(`/api/teams/${team.id}`);

    expect(joined.status).toBe(200);
    expect(asMember.status).toBe(200);
    expect(asMember.body).toMatchObject({ id: team.id });

    const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
    const before = await admin.get(`/api/teams/${team.id}`);
    const denied = await exMember.del(`/api/teams/${team.id}`);
    const after = await admin.get(`/api/teams/${team.id}`);

    expect(removed.status).toBe(200);
    expect(before.status).toBe(200);
    expect(denied.status).toBe(401);
    expect(denied.body).not.toEqual({ ok: true });
    // The team is unchanged.
    expect(after.status).toBe(200);
    expect(after.body).toEqual(before.body);
  } finally {
    await deleteTeam(admin, team.id);
    await deleteUser(admin, created.id);
  }
});

test('GET /api/teams/{teamId} denies a manager that was removed from the team and keeps the team', async ({
  admin,
  api,
}) => {
  const created = await createUser(admin);
  const team = await createTeam(admin);

  try {
    const joined = await admin.post(`/api/teams/${team.id}/users`, {
      userId: created.id,
      role: ROLES.teamManager,
    });
    const exMember = api.bearer(
      await login(api, { username: created.username, password: created.password }),
    );

    // While still a member the same login can read the team.
    const asMember = await exMember.get(`/api/teams/${team.id}`);

    expect(joined.status).toBe(200);
    expect(asMember.status).toBe(200);
    expect(asMember.body).toMatchObject({ id: team.id });

    const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
    const before = await admin.get(`/api/teams/${team.id}`);
    const denied = await exMember.get(`/api/teams/${team.id}`);
    const deniedWrite = await exMember.post(`/api/teams/${team.id}`, {
      name: uniqueName('ex-member'),
    });
    const after = await admin.get(`/api/teams/${team.id}`);

    expect(removed.status).toBe(200);
    expect(before.status).toBe(200);
    expect(denied.status).toBe(401);
    expect(denied.body).not.toMatchObject({ id: team.id });
    expect(deniedWrite.status).toBe(401);
    // The team is unchanged.
    expect(after.status).toBe(200);
    expect(after.body).toEqual(before.body);
  } finally {
    await deleteTeam(admin, team.id);
    await deleteUser(admin, created.id);
  }
});

test('POST /api/teams/{teamId} denies a manager that was removed from the team and keeps the team', async ({
  admin,
  api,
}) => {
  const created = await createUser(admin);
  const team = await createTeam(admin);

  try {
    const joined = await admin.post(`/api/teams/${team.id}/users`, {
      userId: created.id,
      role: ROLES.teamManager,
    });
    const exMember = api.bearer(
      await login(api, { username: created.username, password: created.password }),
    );

    // While still a manager the same login can update the team.
    const memberName = uniqueName('member-update');
    const asMember = await exMember.post(`/api/teams/${team.id}`, { name: memberName });

    expect(joined.status).toBe(200);
    expect(asMember.status).toBe(200);
    expect(asMember.body).toMatchObject({ id: team.id, name: memberName });

    const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
    const before = await admin.get(`/api/teams/${team.id}`);
    const denied = await exMember.post(`/api/teams/${team.id}`, {
      name: uniqueName('ex-member'),
      accessCode: `team_${uniqueName('code')}`,
    });
    const after = await admin.get(`/api/teams/${team.id}`);

    expect(removed.status).toBe(200);
    expect(before.status).toBe(200);
    expect(before.body).toMatchObject({ id: team.id, name: memberName });
    expect(denied.status).toBe(401);
    expect(denied.body).not.toMatchObject({ id: team.id });
    // The team is unchanged.
    expect(after.status).toBe(200);
    expect(after.body).toEqual(before.body);
  } finally {
    await deleteTeam(admin, team.id);
    await deleteUser(admin, created.id);
  }
});

test('GET /api/teams/{teamId}/boards denies a manager that was removed from the team and keeps the team', async ({
  admin,
  api,
}) => {
  const created = await createUser(admin);
  const team = await createTeam(admin);
  let boardId = '';

  try {
    const joined = await admin.post(`/api/teams/${team.id}/users`, {
      userId: created.id,
      role: ROLES.teamManager,
    });
    const board = await admin.post('/api/boards', {
      type: 'mixed',
      name: uniqueName('team-board'),
      description: '',
      teamId: team.id,
    });

    expect(joined.status).toBe(200);
    expect(board.status).toBe(200);

    boardId = board.body.id;

    const exMember = api.bearer(
      await login(api, { username: created.username, password: created.password }),
    );

    // While still a member the same login can list the team boards.
    const asMember = await exMember.get(`/api/teams/${team.id}/boards`);

    expect(asMember.status).toBe(200);
    expect(asMember.body.data.map((b: any) => b.id)).toContain(boardId);

    const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
    const beforeTeam = await admin.get(`/api/teams/${team.id}`);
    const beforeBoards = await admin.get(`/api/teams/${team.id}/boards`);
    const denied = await exMember.get(`/api/teams/${team.id}/boards`);
    const deniedWrite = await exMember.post(`/api/teams/${team.id}`, {
      name: uniqueName('ex-member'),
    });
    const afterTeam = await admin.get(`/api/teams/${team.id}`);
    const afterBoards = await admin.get(`/api/teams/${team.id}/boards`);

    expect(removed.status).toBe(200);
    expect(beforeTeam.status).toBe(200);
    expect(beforeBoards.status).toBe(200);
    expect(denied.status).toBe(401);
    expect(denied.body).not.toHaveProperty('data');
    expect(deniedWrite.status).toBe(401);
    // The team and its boards are unchanged.
    expect(afterTeam.status).toBe(200);
    expect(afterTeam.body).toEqual(beforeTeam.body);
    expect(afterBoards.status).toBe(200);
    expect(afterBoards.body).toEqual(beforeBoards.body);
  } finally {
    if (boardId) {
      await admin.del(`/api/boards/${boardId}`);
    }
    await deleteTeam(admin, team.id);
    await deleteUser(admin, created.id);
  }
});

test('GET /api/teams/{teamId}/links denies a manager that was removed from the team and keeps the team', async ({
  admin,
  api,
}) => {
  const created = await createUser(admin);
  const team = await createTeam(admin);
  let linkId = '';

  try {
    const joined = await admin.post(`/api/teams/${team.id}/users`, {
      userId: created.id,
      role: ROLES.teamManager,
    });
    const link = await createLink(admin, { teamId: team.id });

    expect(joined.status).toBe(200);

    linkId = link.id;

    const exMember = api.bearer(
      await login(api, { username: created.username, password: created.password }),
    );

    // While still a member the same login can list the team links.
    const asMember = await exMember.get(`/api/teams/${team.id}/links`);

    expect(asMember.status).toBe(200);
    expect(asMember.body.data.map((l: any) => l.id)).toContain(linkId);

    const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
    const beforeTeam = await admin.get(`/api/teams/${team.id}`);
    const beforeLinks = await admin.get(`/api/teams/${team.id}/links`);
    const denied = await exMember.get(`/api/teams/${team.id}/links`);
    const deniedWrite = await exMember.post(`/api/teams/${team.id}`, {
      name: uniqueName('ex-member'),
    });
    const afterTeam = await admin.get(`/api/teams/${team.id}`);
    const afterLinks = await admin.get(`/api/teams/${team.id}/links`);

    expect(removed.status).toBe(200);
    expect(beforeTeam.status).toBe(200);
    expect(beforeLinks.status).toBe(200);
    expect(denied.status).toBe(401);
    expect(denied.body).not.toHaveProperty('data');
    expect(deniedWrite.status).toBe(401);
    // The team and its links are unchanged.
    expect(afterTeam.status).toBe(200);
    expect(afterTeam.body).toEqual(beforeTeam.body);
    expect(afterLinks.status).toBe(200);
    expect(afterLinks.body).toEqual(beforeLinks.body);
  } finally {
    if (linkId) {
      await deleteLink(admin, linkId);
    }
    await deleteTeam(admin, team.id);
    await deleteUser(admin, created.id);
  }
});

test('GET /api/teams/{teamId}/pixels denies a manager that was removed from the team and keeps the team', async ({
  admin,
  api,
}) => {
  const created = await createUser(admin);
  const team = await createTeam(admin);
  let pixelId = '';

  try {
    const joined = await admin.post(`/api/teams/${team.id}/users`, {
      userId: created.id,
      role: ROLES.teamManager,
    });
    const pixel = await createPixel(admin, { teamId: team.id });

    expect(joined.status).toBe(200);

    pixelId = pixel.id;

    const exMember = api.bearer(
      await login(api, { username: created.username, password: created.password }),
    );

    // While still a member the same login can list the team pixels.
    const asMember = await exMember.get(`/api/teams/${team.id}/pixels`);

    expect(asMember.status).toBe(200);
    expect(asMember.body.data.map((p: any) => p.id)).toContain(pixelId);

    const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
    const beforeTeam = await admin.get(`/api/teams/${team.id}`);
    const beforePixels = await admin.get(`/api/teams/${team.id}/pixels`);
    const denied = await exMember.get(`/api/teams/${team.id}/pixels`);
    const deniedWrite = await exMember.post(`/api/teams/${team.id}`, {
      name: uniqueName('ex-member'),
    });
    const afterTeam = await admin.get(`/api/teams/${team.id}`);
    const afterPixels = await admin.get(`/api/teams/${team.id}/pixels`);

    expect(removed.status).toBe(200);
    expect(beforeTeam.status).toBe(200);
    expect(beforePixels.status).toBe(200);
    expect(denied.status).toBe(401);
    expect(denied.body).not.toHaveProperty('data');
    expect(deniedWrite.status).toBe(401);
    // The team and its pixels are unchanged.
    expect(afterTeam.status).toBe(200);
    expect(afterTeam.body).toEqual(beforeTeam.body);
    expect(afterPixels.status).toBe(200);
    expect(afterPixels.body).toEqual(beforePixels.body);
  } finally {
    if (pixelId) {
      await deletePixel(admin, pixelId);
    }
    await deleteTeam(admin, team.id);
    await deleteUser(admin, created.id);
  }
});

test('GET /api/teams/{teamId}/websites denies a manager that was removed from the team and keeps the team', async ({
  admin,
  api,
}) => {
  const created = await createUser(admin);
  const team = await createTeam(admin);
  let websiteId = '';

  try {
    const joined = await admin.post(`/api/teams/${team.id}/users`, {
      userId: created.id,
      role: ROLES.teamManager,
    });
    const website = await createWebsite(admin, { teamId: team.id });

    expect(joined.status).toBe(200);

    websiteId = website.id;

    const exMember = api.bearer(
      await login(api, { username: created.username, password: created.password }),
    );

    // While still a member the same login can list the team websites.
    const asMember = await exMember.get(`/api/teams/${team.id}/websites`);

    expect(asMember.status).toBe(200);
    expect(asMember.body.data.map((w: any) => w.id)).toContain(websiteId);

    const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
    const beforeTeam = await admin.get(`/api/teams/${team.id}`);
    const beforeWebsites = await admin.get(`/api/teams/${team.id}/websites`);
    const denied = await exMember.get(`/api/teams/${team.id}/websites`);
    const deniedWrite = await exMember.post(`/api/teams/${team.id}`, {
      name: uniqueName('ex-member'),
    });
    const afterTeam = await admin.get(`/api/teams/${team.id}`);
    const afterWebsites = await admin.get(`/api/teams/${team.id}/websites`);

    expect(removed.status).toBe(200);
    expect(beforeTeam.status).toBe(200);
    expect(beforeWebsites.status).toBe(200);
    expect(denied.status).toBe(401);
    expect(denied.body).not.toHaveProperty('data');
    expect(deniedWrite.status).toBe(401);
    // The team and its websites are unchanged.
    expect(afterTeam.status).toBe(200);
    expect(afterTeam.body).toEqual(beforeTeam.body);
    expect(afterWebsites.status).toBe(200);
    expect(afterWebsites.body).toEqual(beforeWebsites.body);
  } finally {
    if (websiteId) {
      await deleteWebsite(admin, websiteId);
    }
    await deleteTeam(admin, team.id);
    await deleteUser(admin, created.id);
  }
});

test('GET /api/teams/{teamId}/users denies a manager that was removed from the team and keeps the team', async ({
  admin,
  api,
}) => {
  const created = await createUser(admin);
  const team = await createTeam(admin);

  try {
    const joined = await admin.post(`/api/teams/${team.id}/users`, {
      userId: created.id,
      role: ROLES.teamManager,
    });

    expect(joined.status).toBe(200);

    const exMember = api.bearer(
      await login(api, { username: created.username, password: created.password }),
    );

    // While still a member the same login can list the team users.
    const asMember = await exMember.get(`/api/teams/${team.id}/users`);

    expect(asMember.status).toBe(200);
    expect(asMember.body.data.map((m: any) => m.user.id)).toContain(created.id);

    const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
    const beforeTeam = await admin.get(`/api/teams/${team.id}`);
    const beforeUsers = await admin.get(`/api/teams/${team.id}/users`);
    const denied = await exMember.get(`/api/teams/${team.id}/users`);
    const deniedWrite = await exMember.post(`/api/teams/${team.id}`, {
      name: uniqueName('ex-member'),
    });
    const afterTeam = await admin.get(`/api/teams/${team.id}`);
    const afterUsers = await admin.get(`/api/teams/${team.id}/users`);

    expect(removed.status).toBe(200);
    expect(beforeTeam.status).toBe(200);
    expect(beforeUsers.status).toBe(200);
    expect(beforeUsers.body.data.map((m: any) => m.user.id)).not.toContain(created.id);
    expect(denied.status).toBe(401);
    expect(denied.body).not.toHaveProperty('data');
    expect(deniedWrite.status).toBe(401);
    // The team and its users are unchanged.
    expect(afterTeam.status).toBe(200);
    expect(afterTeam.body).toEqual(beforeTeam.body);
    expect(afterUsers.status).toBe(200);
    expect(afterUsers.body).toEqual(beforeUsers.body);
  } finally {
    await deleteTeam(admin, team.id);
    await deleteUser(admin, created.id);
  }
});

test('POST /api/teams/{teamId}/users denies a manager that was removed from the team and keeps the team', async ({
  admin,
  api,
}) => {
  const created = await createUser(admin);
  const first = await createUser(admin);
  const second = await createUser(admin);
  const team = await createTeam(admin);

  try {
    const joined = await admin.post(`/api/teams/${team.id}/users`, {
      userId: created.id,
      role: ROLES.teamManager,
    });

    expect(joined.status).toBe(200);

    const exMember = api.bearer(
      await login(api, { username: created.username, password: created.password }),
    );

    // While still a manager the same login can add a member.
    const asMember = await exMember.post(`/api/teams/${team.id}/users`, {
      userId: first.id,
      role: ROLES.teamMember,
    });

    expect(asMember.status).toBe(200);
    expect(asMember.body).toMatchObject({ teamId: team.id, userId: first.id });

    const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
    const beforeTeam = await admin.get(`/api/teams/${team.id}`);
    const beforeUsers = await admin.get(`/api/teams/${team.id}/users`);
    const denied = await exMember.post(`/api/teams/${team.id}/users`, {
      userId: second.id,
      role: ROLES.teamMember,
    });
    const afterTeam = await admin.get(`/api/teams/${team.id}`);
    const afterUsers = await admin.get(`/api/teams/${team.id}/users`);

    expect(removed.status).toBe(200);
    expect(beforeTeam.status).toBe(200);
    expect(beforeUsers.status).toBe(200);
    expect(beforeUsers.body.data.map((m: any) => m.user.id)).not.toContain(created.id);
    expect(beforeUsers.body.data.map((m: any) => m.user.id)).not.toContain(second.id);
    expect(denied.status).toBe(401);
    expect(denied.body).not.toMatchObject({ teamId: team.id });
    // The team and its users are unchanged: nobody was added.
    expect(afterTeam.status).toBe(200);
    expect(afterTeam.body).toEqual(beforeTeam.body);
    expect(afterUsers.status).toBe(200);
    expect(afterUsers.body).toEqual(beforeUsers.body);
    expect(afterUsers.body.data.map((m: any) => m.user.id)).not.toContain(second.id);
  } finally {
    await deleteTeam(admin, team.id);
    await deleteUser(admin, second.id);
    await deleteUser(admin, first.id);
    await deleteUser(admin, created.id);
  }
});

test('GET /api/teams/{teamId}/users/{userId} denies a manager that was removed from the team and keeps the team', async ({
  admin,
  api,
}) => {
  const created = await createUser(admin);
  const target = await createUser(admin);
  const team = await createTeam(admin);

  try {
    const joined = await admin.post(`/api/teams/${team.id}/users`, {
      userId: created.id,
      role: ROLES.teamManager,
    });
    const targetJoined = await admin.post(`/api/teams/${team.id}/users`, {
      userId: target.id,
      role: ROLES.teamMember,
    });

    expect(joined.status).toBe(200);
    expect(targetJoined.status).toBe(200);

    const exMember = api.bearer(
      await login(api, { username: created.username, password: created.password }),
    );

    // While still a manager the same login can read a team member.
    const asMember = await exMember.get(`/api/teams/${team.id}/users/${target.id}`);

    expect(asMember.status).toBe(200);
    expect(asMember.body).toMatchObject({ teamId: team.id, userId: target.id });

    const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
    const beforeTeam = await admin.get(`/api/teams/${team.id}`);
    const beforeMember = await admin.get(`/api/teams/${team.id}/users/${target.id}`);
    const denied = await exMember.get(`/api/teams/${team.id}/users/${target.id}`);
    const deniedWrite = await exMember.post(`/api/teams/${team.id}/users/${target.id}`, {
      role: ROLES.teamManager,
    });
    const afterTeam = await admin.get(`/api/teams/${team.id}`);
    const afterMember = await admin.get(`/api/teams/${team.id}/users/${target.id}`);

    expect(removed.status).toBe(200);
    expect(beforeTeam.status).toBe(200);
    expect(beforeMember.status).toBe(200);
    expect(beforeMember.body).toMatchObject({ teamId: team.id, userId: target.id });
    expect(denied.status).toBe(401);
    expect(denied.body).not.toMatchObject({ teamId: team.id });
    expect(deniedWrite.status).toBe(401);
    // The team and the member are unchanged.
    expect(afterTeam.status).toBe(200);
    expect(afterTeam.body).toEqual(beforeTeam.body);
    expect(afterMember.status).toBe(200);
    expect(afterMember.body).toEqual(beforeMember.body);
    expect(afterMember.body.role).toBe(ROLES.teamMember);
  } finally {
    await deleteTeam(admin, team.id);
    await deleteUser(admin, target.id);
    await deleteUser(admin, created.id);
  }
});

test('POST /api/teams/{teamId}/users/{userId} denies a manager that was removed from the team and keeps the member role', async ({
  admin,
  api,
}) => {
  const created = await createUser(admin);
  const target = await createUser(admin);
  const team = await createTeam(admin);

  try {
    const joined = await admin.post(`/api/teams/${team.id}/users`, {
      userId: created.id,
      role: ROLES.teamManager,
    });
    const targetJoined = await admin.post(`/api/teams/${team.id}/users`, {
      userId: target.id,
      role: ROLES.teamMember,
    });

    expect(joined.status).toBe(200);
    expect(targetJoined.status).toBe(200);

    const exMember = api.bearer(
      await login(api, { username: created.username, password: created.password }),
    );

    // While still a manager the same login can update a team member's role.
    const asMember = await exMember.post(`/api/teams/${team.id}/users/${target.id}`, {
      role: ROLES.teamViewOnly,
    });

    expect(asMember.status).toBe(200);
    expect(asMember.body).toMatchObject({
      teamId: team.id,
      userId: target.id,
      role: ROLES.teamViewOnly,
    });

    const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
    const beforeTeam = await admin.get(`/api/teams/${team.id}`);
    const beforeMember = await admin.get(`/api/teams/${team.id}/users/${target.id}`);
    const denied = await exMember.post(`/api/teams/${team.id}/users/${target.id}`, {
      role: ROLES.teamManager,
    });
    const afterTeam = await admin.get(`/api/teams/${team.id}`);
    const afterMember = await admin.get(`/api/teams/${team.id}/users/${target.id}`);

    expect(removed.status).toBe(200);
    expect(beforeTeam.status).toBe(200);
    expect(beforeMember.status).toBe(200);
    expect(beforeMember.body).toMatchObject({ teamId: team.id, userId: target.id });
    expect(beforeMember.body.role).toBe(ROLES.teamViewOnly);
    expect(denied.status).toBe(401);
    expect(denied.body).not.toMatchObject({ teamId: team.id });
    // The team and the member are unchanged: the role was not escalated.
    expect(afterTeam.status).toBe(200);
    expect(afterTeam.body).toEqual(beforeTeam.body);
    expect(afterMember.status).toBe(200);
    expect(afterMember.body).toEqual(beforeMember.body);
    expect(afterMember.body.role).toBe(ROLES.teamViewOnly);
  } finally {
    await deleteTeam(admin, team.id);
    await deleteUser(admin, target.id);
    await deleteUser(admin, created.id);
  }
});
