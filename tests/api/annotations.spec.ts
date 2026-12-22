import { expect, test } from './fixtures';
import { login } from './helpers/auth';
import { ROLES, UNKNOWN_UUID } from './helpers/constants';
import {
  createTeam,
  createUser,
  createWebsite,
  deleteTeam,
  deleteUser,
  deleteWebsite,
  uniqueName,
} from './helpers/entities';

test.describe('Annotations', () => {
  test.describe.configure({ mode: 'serial' });

  const date = new Date('2026-01-15T12:00:00.000Z');

  let websiteId = '';
  let annotationId = '';
  let base = '';
  let teamWebsiteId = '';

  test.beforeAll(async ({ admin }) => {
    websiteId = (await createWebsite(admin)).id;
    base = `/api/websites/${websiteId}/annotations`;
  });

  test.afterAll(async ({ admin }) => {
    if (websiteId) {
      await deleteWebsite(admin, websiteId);
    }

    if (teamWebsiteId) {
      await deleteWebsite(admin, teamWebsiteId);
    }
  });

  test('POST /api/websites/{websiteId}/annotations creates an annotation', async ({
    admin,
    seed,
  }) => {
    const note = uniqueName('note');
    const response = await admin.post(base, { date: date.toISOString(), note });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      id: expect.any(String),
      websiteId,
      userId: seed.admin.id,
      date: date.toISOString(),
      allDay: true,
      note,
      createdAt: expect.any(String),
    });

    annotationId = response.body.id;
  });

  test('POST /api/websites/{websiteId}/annotations validates and requires permission', async ({
    admin,
    user,
    viewer,
    api,
  }) => {
    const missingNote = await admin.post(base, { date: date.toISOString() });
    const emptyNote = await admin.post(base, { date: date.toISOString(), note: '' });
    const badDate = await admin.post(base, { date: 'not-a-date', note: 'x' });
    const tooLong = await admin.post(base, { date: date.toISOString(), note: 'x'.repeat(501) });
    const notOwner = await user.post(base, { date: date.toISOString(), note: 'x' });
    const denied = await viewer.post(base, { date: date.toISOString(), note: 'x' });
    const anonymous = await api.post(base, { date: date.toISOString(), note: 'x' });

    expect(missingNote.status).toBe(400);
    expect(emptyNote.status).toBe(400);
    expect(badDate.status).toBe(400);
    expect(tooLong.status).toBe(400);
    expect(notOwner.status).toBe(401);
    expect(denied.status).toBe(401);
    expect(anonymous.status).toBe(401);
  });

  test('GET /api/websites/{websiteId}/annotations lists annotations', async ({
    admin,
    viewer,
    share,
    seed,
  }) => {
    const response = await admin.get(base);
    const inRange = await admin.get(base, {
      params: { startAt: date.getTime() - 1000, endAt: date.getTime() + 1000 },
    });
    const outOfRange = await admin.get(base, {
      params: { startAt: date.getTime() + 86_400_000, endAt: date.getTime() + 2 * 86_400_000 },
    });
    const search = await admin.get(base, { params: { search: 'zzz-no-such-note' } });
    const paged = await admin.get(base, { params: { page: 1, pageSize: 1 } });
    const denied = await viewer.get(base);
    const shared = await (await share()).get(`/api/websites/${seed.website.id}/annotations`);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      data: expect.any(Array),
      count: 1,
      page: 1,
      pageSize: expect.any(Number),
    });
    expect(response.body.data[0]).toMatchObject({ id: annotationId, websiteId });
    expect(inRange.body.data.map((a: any) => a.id)).toEqual([annotationId]);
    expect(outOfRange.body.data).toHaveLength(0);
    expect(search.body.data).toHaveLength(0);
    expect(paged.body.pageSize).toBe(1);
    expect(denied.status).toBe(401);
    expect(shared.status).toBe(200);
  });

  test('GET /api/websites/{websiteId}/annotations is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // Admins bypass the view check, so both allowed roles use a regular user.
    teamWebsiteId = (await createWebsite(admin, { teamId: seed.team.id })).id;

    const owner = await user.get(`/api/websites/${seed.website2.id}/annotations`);
    const collaborator = await user.get(`/api/websites/${teamWebsiteId}/annotations`);
    const hostilePersonal = await viewer.get(`/api/websites/${seed.website2.id}/annotations`);
    const hostileTeam = await viewer.get(`/api/websites/${teamWebsiteId}/annotations`);

    expect(owner.status).toBe(200);
    expect(collaborator.status).toBe(200);
    expect(hostilePersonal.status).toBe(401);
    expect(hostileTeam.status).toBe(401);
  });

  test('GET /api/websites/{websiteId}/annotations/{annotationId} returns an annotation', async ({
    admin,
    viewer,
  }) => {
    const response = await admin.get(`${base}/${annotationId}`);
    const denied = await viewer.get(`${base}/${annotationId}`);
    const unknown = await admin.get(`${base}/${UNKNOWN_UUID}`);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ id: annotationId, websiteId, allDay: true });
    expect(denied.status).toBe(401);
    expect(unknown.status).toBe(404);
  });

  test('POST /api/websites/{websiteId}/annotations/{annotationId} updates an annotation', async ({
    admin,
    user,
  }) => {
    const note = uniqueName('updated');
    const newDate = new Date('2026-02-01T08:30:00.000Z');
    const response = await admin.post(`${base}/${annotationId}`, {
      date: newDate.toISOString(),
      note,
      allDay: false,
    });
    const invalid = await admin.post(`${base}/${annotationId}`, { date: newDate.toISOString() });
    const unknown = await admin.post(`${base}/${UNKNOWN_UUID}`, {
      date: newDate.toISOString(),
      note,
    });
    const denied = await user.post(`${base}/${annotationId}`, {
      date: newDate.toISOString(),
      note,
    });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      id: annotationId,
      date: newDate.toISOString(),
      note,
      allDay: false,
    });
    expect(invalid.status).toBe(400);
    expect(unknown.status).toBe(404);
    expect(denied.status).toBe(401);
  });

  test('DELETE /api/websites/{websiteId}/annotations/{annotationId} deletes an annotation', async ({
    admin,
    user,
  }) => {
    const denied = await user.del(`${base}/${annotationId}`);
    const response = await admin.del(`${base}/${annotationId}`);
    const gone = await admin.get(`${base}/${annotationId}`);
    const again = await admin.del(`${base}/${annotationId}`);

    expect(denied.status).toBe(401);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true });
    expect(gone.status).toBe(404);
    expect(again.status).toBe(404);

    annotationId = '';
  });

  test('POST /api/websites/{websiteId}/annotations allows team members and denies outsiders', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    const team = await createTeam(admin);
    let teamWebsiteId = '';

    try {
      const member = await admin.post(`/api/teams/${team.id}/users`, {
        userId: seed.user.id,
        role: 'team-member',
      });
      expect(member.status).toBe(200);

      teamWebsiteId = (await createWebsite(admin, { teamId: team.id })).id;

      const path = `/api/websites/${teamWebsiteId}/annotations`;
      const data = { date: date.toISOString(), note: uniqueName('note') };
      const denied = await viewer.post(path, data);
      const owner = await admin.post(path, data);
      const collaborator = await user.post(path, data);

      expect(denied.status).toBe(401);
      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
      expect(collaborator.body).toMatchObject({ websiteId: teamWebsiteId, userId: seed.user.id });
    } finally {
      if (teamWebsiteId) {
        await deleteWebsite(admin, teamWebsiteId);
      }

      await deleteTeam(admin, team.id);
    }
  });

  test('DELETE /api/websites/{websiteId}/annotations/{annotationId} is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // Admins bypass the permission check, so both allowed roles use a regular user.
    let personalWebsiteId = '';
    let sharedWebsiteId = '';

    try {
      personalWebsiteId = (await createWebsite(user)).id;
      sharedWebsiteId = (await createWebsite(admin, { teamId: seed.team.id })).id;

      const data = { date: date.toISOString(), note: uniqueName('note') };
      const owned = await user.post(`/api/websites/${personalWebsiteId}/annotations`, data);
      const shared = await admin.post(`/api/websites/${sharedWebsiteId}/annotations`, data);

      expect(owned.status).toBe(200);
      expect(shared.status).toBe(200);

      const ownedPath = `/api/websites/${personalWebsiteId}/annotations/${owned.body.id}`;
      const sharedPath = `/api/websites/${sharedWebsiteId}/annotations/${shared.body.id}`;

      const hostilePersonal = await viewer.del(ownedPath);
      const hostileTeam = await viewer.del(sharedPath);
      // The allowed deletes only succeed if the denied ones removed nothing.
      const owner = await user.del(ownedPath);
      const collaborator = await user.del(sharedPath);

      expect(hostilePersonal.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(owner.status).toBe(200);
      expect(collaborator.status).toBe(200);
    } finally {
      if (personalWebsiteId) {
        await deleteWebsite(admin, personalWebsiteId);
      }

      if (sharedWebsiteId) {
        await deleteWebsite(admin, sharedWebsiteId);
      }
    }
  });

  test('GET /api/websites/{websiteId}/annotations/{annotationId} is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // Admins bypass the permission check, so both allowed roles use a regular user.
    let personalWebsiteId = '';
    let sharedWebsiteId = '';

    try {
      personalWebsiteId = (await createWebsite(user)).id;
      sharedWebsiteId = (await createWebsite(admin, { teamId: seed.team.id })).id;

      const data = { date: date.toISOString(), note: uniqueName('note') };
      const owned = await user.post(`/api/websites/${personalWebsiteId}/annotations`, data);
      const shared = await admin.post(`/api/websites/${sharedWebsiteId}/annotations`, data);

      expect(owned.status).toBe(200);
      expect(shared.status).toBe(200);

      const ownedPath = `/api/websites/${personalWebsiteId}/annotations/${owned.body.id}`;
      const sharedPath = `/api/websites/${sharedWebsiteId}/annotations/${shared.body.id}`;

      const owner = await user.get(ownedPath);
      const collaborator = await user.get(sharedPath);
      const hostilePersonal = await viewer.get(ownedPath);
      const hostileTeam = await viewer.get(sharedPath);

      expect(owner.status).toBe(200);
      expect(owner.body).toMatchObject({ id: owned.body.id, websiteId: personalWebsiteId });
      expect(collaborator.status).toBe(200);
      expect(collaborator.body).toMatchObject({ id: shared.body.id, websiteId: sharedWebsiteId });
      expect(hostilePersonal.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
    } finally {
      if (personalWebsiteId) {
        await deleteWebsite(admin, personalWebsiteId);
      }

      if (sharedWebsiteId) {
        await deleteWebsite(admin, sharedWebsiteId);
      }
    }
  });

  test('DELETE /api/websites/{websiteId}/annotations/{annotationId} denies a hostile user swapping in another parent website', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // The viewer owns nothing and cannot create websites, so its "own" parents are websites it has no access to.
    let personalWebsiteId = '';
    let otherWebsiteId = '';

    try {
      personalWebsiteId = (await createWebsite(user)).id;
      otherWebsiteId = (await createWebsite(admin)).id;

      const data = { date: date.toISOString(), note: uniqueName('note') };
      const owned = await user.post(`/api/websites/${personalWebsiteId}/annotations`, data);

      expect(owned.status).toBe(200);

      const annotationId = owned.body.id;
      const ownedPath = `/api/websites/${personalWebsiteId}/annotations/${annotationId}`;

      for (const parentId of [seed.website.id, otherWebsiteId, UNKNOWN_UUID]) {
        const removed = await viewer.del(`/api/websites/${parentId}/annotations/${annotationId}`);

        expect([401, 404]).toContain(removed.status);
      }

      // The owner's annotation is still there and unchanged after the denied deletes.
      const after = await user.get(ownedPath);

      expect(after.status).toBe(200);
      expect(after.body).toMatchObject({
        id: annotationId,
        websiteId: personalWebsiteId,
        note: data.note,
      });
    } finally {
      if (personalWebsiteId) {
        await deleteWebsite(admin, personalWebsiteId);
      }

      if (otherWebsiteId) {
        await deleteWebsite(admin, otherWebsiteId);
      }
    }
  });

  test('GET /api/websites/{websiteId}/annotations/{annotationId} denies a hostile user swapping in another parent website', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // The viewer owns nothing and cannot create websites, so its "own" parents are websites it has no access to.
    let personalWebsiteId = '';
    let otherWebsiteId = '';

    try {
      personalWebsiteId = (await createWebsite(user)).id;
      otherWebsiteId = (await createWebsite(admin)).id;

      const data = { date: date.toISOString(), note: uniqueName('note') };
      const owned = await user.post(`/api/websites/${personalWebsiteId}/annotations`, data);

      expect(owned.status).toBe(200);

      const annotationId = owned.body.id;
      const ownedPath = `/api/websites/${personalWebsiteId}/annotations/${annotationId}`;
      const change = { ...data, note: uniqueName('changed') };

      for (const parentId of [seed.website.id, otherWebsiteId, UNKNOWN_UUID]) {
        const swapped = `/api/websites/${parentId}/annotations/${annotationId}`;
        const read = await viewer.get(swapped);
        const write = await viewer.post(swapped, change);

        expect([401, 404]).toContain(read.status);
        expect([401, 404]).toContain(write.status);
        expect(read.text).not.toContain(data.note);
      }

      // The owner's annotation is unchanged after the denied writes.
      const after = await user.get(ownedPath);

      expect(after.status).toBe(200);
      expect(after.body).toMatchObject({
        id: annotationId,
        websiteId: personalWebsiteId,
        note: data.note,
      });
    } finally {
      if (personalWebsiteId) {
        await deleteWebsite(admin, personalWebsiteId);
      }

      if (otherWebsiteId) {
        await deleteWebsite(admin, otherWebsiteId);
      }
    }
  });

  test('GET /api/websites/{websiteId}/annotations/{annotationId} denies an attacker who owns the swapped-in parent website', async ({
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

      const data = { date: date.toISOString(), note: uniqueName('note') };

      // The attacker really controls its own parent: it can create and read an annotation there.
      const own = await attacker.post(`/api/websites/${attackerWebsiteId}/annotations`, data);
      expect(own.status).toBe(200);

      const attackerAnnotationId = own.body.id;
      const attackerRead = await attacker.get(
        `/api/websites/${attackerWebsiteId}/annotations/${attackerAnnotationId}`,
      );
      expect(attackerRead.status).toBe(200);

      const ownerAnnotation = await user.post(`/api/websites/${ownerWebsiteId}/annotations`, data);
      expect(ownerAnnotation.status).toBe(200);

      const ownerAnnotationId = ownerAnnotation.body.id;
      const ownerAnnotationPath = `/api/websites/${ownerWebsiteId}/annotations/${ownerAnnotationId}`;

      const swapped = await attacker.get(
        `/api/websites/${attackerWebsiteId}/annotations/${ownerAnnotationId}`,
      );

      expect([401, 404]).toContain(swapped.status);
      expect(swapped.text).not.toContain(data.note);
      expect(swapped.text).not.toContain(ownerAnnotationId);

      // The owner's annotation is unchanged after the denied read.
      const after = await user.get(ownerAnnotationPath);

      expect(after.status).toBe(200);
      expect(after.body).toMatchObject({
        id: ownerAnnotationId,
        websiteId: ownerWebsiteId,
        note: data.note,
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

  test('POST /api/websites/{websiteId}/annotations/{annotationId} denies an attacker who owns the swapped-in parent website', async ({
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

      const data = { date: date.toISOString(), note: uniqueName('note') };

      // The attacker really controls its own parent: it can create and update an annotation there.
      const own = await attacker.post(`/api/websites/${attackerWebsiteId}/annotations`, data);
      expect(own.status).toBe(200);

      const attackerPath = `/api/websites/${attackerWebsiteId}/annotations/${own.body.id}`;
      const attackerUpdate = await attacker.post(attackerPath, {
        ...data,
        note: uniqueName('own-changed'),
      });
      expect(attackerUpdate.status).toBe(200);

      const ownerAnnotation = await user.post(`/api/websites/${ownerWebsiteId}/annotations`, data);
      expect(ownerAnnotation.status).toBe(200);

      const ownerAnnotationId = ownerAnnotation.body.id;
      const ownerAnnotationPath = `/api/websites/${ownerWebsiteId}/annotations/${ownerAnnotationId}`;
      const change = { ...data, note: uniqueName('changed') };

      const swapped = await attacker.post(
        `/api/websites/${attackerWebsiteId}/annotations/${ownerAnnotationId}`,
        change,
      );

      expect([401, 404]).toContain(swapped.status);
      expect(swapped.text).not.toContain(change.note);
      expect(swapped.text).not.toContain(ownerAnnotationId);

      // The owner's annotation is unchanged after the denied write.
      const after = await user.get(ownerAnnotationPath);

      expect(after.status).toBe(200);
      expect(after.body).toMatchObject({
        id: ownerAnnotationId,
        websiteId: ownerWebsiteId,
        note: data.note,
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

  test('DELETE /api/websites/{websiteId}/annotations/{annotationId} denies an attacker who owns the swapped-in parent website', async ({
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

      const data = { date: date.toISOString(), note: uniqueName('note') };

      // The attacker really controls its own parent: it can create and delete an annotation there.
      const own = await attacker.post(`/api/websites/${attackerWebsiteId}/annotations`, data);
      expect(own.status).toBe(200);

      const attackerPath = `/api/websites/${attackerWebsiteId}/annotations/${own.body.id}`;
      const attackerDelete = await attacker.del(attackerPath);
      expect(attackerDelete.status).toBe(200);

      const ownerAnnotation = await user.post(`/api/websites/${ownerWebsiteId}/annotations`, data);
      expect(ownerAnnotation.status).toBe(200);

      const ownerAnnotationId = ownerAnnotation.body.id;
      const ownerAnnotationPath = `/api/websites/${ownerWebsiteId}/annotations/${ownerAnnotationId}`;

      const swapped = await attacker.del(
        `/api/websites/${attackerWebsiteId}/annotations/${ownerAnnotationId}`,
      );

      expect([401, 404]).toContain(swapped.status);
      expect(swapped.text).not.toContain(ownerAnnotationId);

      // The owner's annotation is unchanged and still present after the denied delete.
      const after = await user.get(ownerAnnotationPath);

      expect(after.status).toBe(200);
      expect(after.body).toMatchObject({
        id: ownerAnnotationId,
        websiteId: ownerWebsiteId,
        note: data.note,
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

  test('POST /api/websites/{websiteId}/annotations/{annotationId} is limited to the owner and team members', async ({
    admin,
    user,
    viewer,
    seed,
  }) => {
    // Admins bypass the permission check, so both allowed roles use a regular user.
    let personalWebsiteId = '';
    let sharedWebsiteId = '';

    try {
      personalWebsiteId = (await createWebsite(user)).id;
      sharedWebsiteId = (await createWebsite(admin, { teamId: seed.team.id })).id;

      const data = { date: date.toISOString(), note: uniqueName('note') };
      const owned = await user.post(`/api/websites/${personalWebsiteId}/annotations`, data);
      const shared = await admin.post(`/api/websites/${sharedWebsiteId}/annotations`, data);

      expect(owned.status).toBe(200);
      expect(shared.status).toBe(200);

      const ownedPath = `/api/websites/${personalWebsiteId}/annotations/${owned.body.id}`;
      const sharedPath = `/api/websites/${sharedWebsiteId}/annotations/${shared.body.id}`;
      const change = { ...data, note: uniqueName('changed') };

      const hostilePersonal = await viewer.post(ownedPath, change);
      const hostileTeam = await viewer.post(sharedPath, change);
      // Read before the allowed updates, which would hide a write by a denied one.
      const untouchedPersonal = await user.get(ownedPath);
      const untouchedTeam = await user.get(sharedPath);
      const owner = await user.post(ownedPath, change);
      const collaborator = await user.post(sharedPath, change);

      expect(hostilePersonal.status).toBe(401);
      expect(hostileTeam.status).toBe(401);
      expect(untouchedPersonal.body.note).toBe(data.note);
      expect(untouchedTeam.body.note).toBe(data.note);
      expect(owner.status).toBe(200);
      expect(owner.body).toMatchObject({ id: owned.body.id, note: change.note });
      expect(collaborator.status).toBe(200);
      expect(collaborator.body).toMatchObject({ id: shared.body.id, note: change.note });
    } finally {
      if (personalWebsiteId) {
        await deleteWebsite(admin, personalWebsiteId);
      }

      if (sharedWebsiteId) {
        await deleteWebsite(admin, sharedWebsiteId);
      }
    }
  });

  test('POST /api/websites/{websiteId}/annotations denies a view-only user even with a team manager role', async ({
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
      const path = `/api/websites/${sharedId}/annotations`;

      const before = await admin.get(path);
      const denied = await viewOnly.post(path, {
        date: date.toISOString(),
        note: uniqueName('view-only'),
      });
      const after = await admin.get(path);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      // The website's annotations are unchanged.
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

  test('DELETE /api/websites/{websiteId}/annotations/{annotationId} denies a view-only user even with a team manager role', async ({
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

      const annotation = await admin.post(`/api/websites/${sharedId}/annotations`, {
        date: date.toISOString(),
        note: uniqueName('view-only'),
      });

      expect(annotation.status).toBe(200);

      const path = `/api/websites/${sharedId}/annotations/${annotation.body.id}`;
      const viewOnly = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      const before = await admin.get(path);
      const denied = await viewOnly.del(path);
      const after = await admin.get(path);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      // The annotation is unchanged.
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

  test('POST /api/websites/{websiteId}/annotations/{annotationId} denies a view-only user even with a team manager role', async ({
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

      const data = { date: date.toISOString(), note: uniqueName('view-only') };
      const annotation = await admin.post(`/api/websites/${sharedId}/annotations`, data);

      expect(annotation.status).toBe(200);

      const path = `/api/websites/${sharedId}/annotations/${annotation.body.id}`;
      const viewOnly = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      const before = await admin.get(path);
      const denied = await viewOnly.post(path, { ...data, note: uniqueName('changed') });
      const after = await admin.get(path);

      expect(before.status).toBe(200);
      expect(denied.status).toBe(401);
      // The annotation is unchanged.
      expect(after.status).toBe(200);
      expect(after.body.note).toBe(data.note);
      expect(after.body).toEqual(before.body);
    } finally {
      if (sharedId) {
        await deleteWebsite(admin, sharedId);
      }

      await deleteTeam(admin, team.id);
      await deleteUser(admin, created.id);
    }
  });

  test('GET /api/websites/{websiteId}/annotations denies a user removed from the team and keeps the annotations', async ({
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
      const path = `/api/websites/${sharedId}/annotations`;

      const annotation = await admin.post(path, {
        date: date.toISOString(),
        note: uniqueName('removed'),
      });
      expect(annotation.status).toBe(200);

      const teamMember = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      const allowed = await teamMember.get(path);
      expect(allowed.status).toBe(200);
      expect(allowed.body.data.map((a: any) => a.id)).toEqual([annotation.body.id]);

      const before = await admin.get(path);
      expect(before.status).toBe(200);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const deniedGet = await teamMember.get(path);
      const deniedPost = await teamMember.post(path, {
        date: date.toISOString(),
        note: uniqueName('after-removal'),
      });
      const after = await admin.get(path);

      expect(deniedGet.status).toBe(401);
      expect(deniedPost.status).toBe(401);
      // The website's annotations are unchanged.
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

  test('POST /api/websites/{websiteId}/annotations denies a user removed from the team and keeps the annotations', async ({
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
      const path = `/api/websites/${sharedId}/annotations`;

      const teamMember = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member, the same login may create an annotation.
      const allowed = await teamMember.post(path, {
        date: date.toISOString(),
        note: uniqueName('member'),
      });
      expect(allowed.status).toBe(200);
      expect(allowed.body).toMatchObject({ id: expect.any(String), websiteId: sharedId });

      const before = await admin.get(path);
      expect(before.status).toBe(200);
      expect(before.body.data.map((a: any) => a.id)).toEqual([allowed.body.id]);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const denied = await teamMember.post(path, {
        date: date.toISOString(),
        note: uniqueName('after-removal'),
      });
      const after = await admin.get(path);

      expect(denied.status).toBe(401);
      // The website's annotations are unchanged.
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

  test('DELETE /api/websites/{websiteId}/annotations/{annotationId} denies a user removed from the team and keeps the annotation', async ({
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

      const annotation = await admin.post(`/api/websites/${sharedId}/annotations`, {
        date: date.toISOString(),
        note: uniqueName('removed'),
      });
      expect(annotation.status).toBe(200);

      const path = `/api/websites/${sharedId}/annotations/${annotation.body.id}`;
      const teamMember = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member, the same login can read the annotation it may later delete.
      const allowed = await teamMember.get(path);
      expect(allowed.status).toBe(200);
      expect(allowed.body).toMatchObject({ id: annotation.body.id, websiteId: sharedId });

      const before = await admin.get(path);
      expect(before.status).toBe(200);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const denied = await teamMember.del(path);
      const after = await admin.get(path);

      expect(denied.status).toBe(401);
      // The annotation is unchanged.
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

  test('POST /api/websites/{websiteId}/annotations/{annotationId} denies a user removed from the team and keeps the annotation', async ({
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

      const annotation = await admin.post(`/api/websites/${sharedId}/annotations`, {
        date: date.toISOString(),
        note: uniqueName('removed'),
      });
      expect(annotation.status).toBe(200);

      const path = `/api/websites/${sharedId}/annotations/${annotation.body.id}`;
      const teamMember = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member, the same login may update the annotation.
      const memberNote = uniqueName('member');
      const allowed = await teamMember.post(path, {
        date: date.toISOString(),
        note: memberNote,
      });
      expect(allowed.status).toBe(200);
      expect(allowed.body).toMatchObject({
        id: annotation.body.id,
        websiteId: sharedId,
        note: memberNote,
      });

      const before = await admin.get(path);
      expect(before.status).toBe(200);
      expect(before.body.note).toBe(memberNote);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const denied = await teamMember.post(path, {
        date: new Date('2026-03-01T00:00:00.000Z').toISOString(),
        note: uniqueName('after-removal'),
      });
      const after = await admin.get(path);

      expect(denied.status).toBe(401);
      // The annotation is unchanged after the attempted write.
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

  test('GET /api/websites/{websiteId}/annotations/{annotationId} denies a user removed from the team and keeps the annotation', async ({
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

      const annotation = await admin.post(`/api/websites/${sharedId}/annotations`, {
        date: date.toISOString(),
        note: uniqueName('removed'),
      });
      expect(annotation.status).toBe(200);

      const path = `/api/websites/${sharedId}/annotations/${annotation.body.id}`;
      const teamMember = api.bearer(
        await login(api, { username: created.username, password: created.password }),
      );

      // While still a member, the same login can read the annotation.
      const allowed = await teamMember.get(path);
      expect(allowed.status).toBe(200);
      expect(allowed.body).toMatchObject({ id: annotation.body.id, websiteId: sharedId });

      const before = await admin.get(path);
      expect(before.status).toBe(200);

      const removed = await admin.del(`/api/teams/${team.id}/users/${created.id}`);
      expect(removed.status).toBe(200);

      const denied = await teamMember.get(path);
      const deniedWrite = await teamMember.post(path, {
        date: new Date('2026-03-01T00:00:00.000Z').toISOString(),
        note: uniqueName('tampered'),
      });
      const after = await admin.get(path);

      expect(denied.status).toBe(401);
      expect(deniedWrite.status).toBe(401);
      // The annotation is unchanged after the attempted write.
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
