/**
 * Teams: each account (each owner row — a logged-in account follows its owner row across devices) has its OWN
 * teams. A team is a name and a list of persona ids for the group table. Nothing here is shared between accounts:
 * adding a ready-made team from the catalog saves a copy, and editing the copy never touches the catalog or
 * anyone else's. Every query is scoped by owner_id.
 */
export const MAX_TEAMS = 30;
export const NAME_MAX = 60;
export const MAX_MEMBERS = 12;   // the group table seats at most 12

const bad = (message, status = 400) => Object.assign(new Error(message), { status });

export function cleanName(name) {
  const n = String(name || '').trim().replace(/\s+/g, ' ');
  if (!n) throw bad('Give the team a name.');
  if (n.length > NAME_MAX) throw bad(`Keep the name under ${NAME_MAX} characters.`);
  return n;
}

/** Unique ids, all of which this account may use, between 1 and 12 of them. */
export function cleanMembers(personaIds, allowedIds) {
  const ids = [...new Set((Array.isArray(personaIds) ? personaIds : []).map(String))];
  if (!ids.length) throw bad('Pick at least one persona for the team.');
  if (ids.length > MAX_MEMBERS) throw bad(`A team seats at most ${MAX_MEMBERS} personas.`);
  const allowed = new Set(allowedIds);
  const nope = ids.filter((id) => !allowed.has(id));
  if (nope.length) throw bad('One of those personas is not available to this account.', 403);
  return ids;
}

const shape = (r) => ({ id: r.id, name: r.name, personaIds: Array.isArray(r.persona_ids) ? r.persona_ids : [], source: r.source || null });

export function makeTeams({ db, now = () => Date.now() }) {
  const iso = () => new Date(now()).toISOString();

  async function list(ownerId) {
    const { data } = await db.from('teams').select('*').eq('owner_id', ownerId).order('created_at', { ascending: true });
    return (data || []).map(shape);
  }

  async function create(ownerId, { name, personaIds, source = null }, allowedIds) {
    const clean = { name: cleanName(name), ids: cleanMembers(personaIds, allowedIds) };
    if ((await list(ownerId)).length >= MAX_TEAMS) throw bad(`You can keep up to ${MAX_TEAMS} teams. Delete one first.`);
    const { data, error } = await db.from('teams')
      .insert({ owner_id: ownerId, name: clean.name, persona_ids: clean.ids, source })
      .select('*').single();
    if (error) throw bad('Could not save the team.', 500);
    return shape(data);
  }

  async function update(ownerId, id, { name, personaIds }, allowedIds) {
    const patch = { updated_at: iso() };
    if (name !== undefined) patch.name = cleanName(name);
    if (personaIds !== undefined) patch.persona_ids = cleanMembers(personaIds, allowedIds);
    const { data } = await db.from('teams').update(patch).eq('id', String(id)).eq('owner_id', ownerId).select('*').maybeSingle();
    if (!data) throw bad('No such team.', 404);
    return shape(data);
  }

  async function remove(ownerId, id) {
    const { data } = await db.from('teams').select('id').eq('id', String(id)).eq('owner_id', ownerId).maybeSingle();
    if (!data) throw bad('No such team.', 404);
    await db.from('teams').delete().eq('id', String(id)).eq('owner_id', ownerId);
    return true;
  }

  /** Copies a catalog team into this account. Adding the same one twice returns the copy it already has. */
  async function addStarter(ownerId, catalogTeam, allowedIds) {
    if (!catalogTeam) throw bad('That ready-made team does not exist.', 404);
    const existing = (await list(ownerId)).find((t) => t.source === catalogTeam.id);
    if (existing) return existing;
    return create(ownerId, { name: catalogTeam.name, personaIds: catalogTeam.personaIds, source: catalogTeam.id }, allowedIds);
  }

  return { list, create, update, remove, addStarter };
}
