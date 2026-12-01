// The /api/teams handler, built around its dependencies so the tests can run it on a fake database.
// Routes are listed in api/teams.js.
import { visiblePersonas } from './access.js';

export function makeTeamsRoute({ teams, requestContext, loadConfig, getCatalog, peekOwner, resolveOwner }) {
  const json = (res, code, body) => { res.setHeader('Cache-Control', 'private, no-store'); res.setHeader('Vary', 'Cookie'); return res.status(code).json(body); };

  return async function handler(req, res) {
    const op = String(req.query?.op || 'list');
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    try {
      const ctx = await requestContext(req);
      const config = await loadConfig();
      const usable = visiblePersonas(config, ctx);
      const allowedIds = usable.map((p) => p.id);
      const catalog = await getCatalog();

      if (op === 'list' && req.method === 'GET') {
        // Reading never creates an identity: a visitor with no owner row yet simply has no teams.
        const ownerId = await peekOwner(req);
        const mine = ownerId ? await teams.list(ownerId) : [];
        const have = new Set(mine.map((t) => t.source).filter(Boolean));
        const starters = catalog.teams
          .filter((t) => !have.has(t.id))
          .map((t) => ({ id: t.id, name: t.name, description: t.description, personaIds: t.personaIds.filter((id) => allowedIds.includes(id)) }))
          .filter((t) => t.personaIds.length);
        return json(res, 200, {
          teams: mine,
          starters,
          personas: usable.map((p) => ({ id: p.id, name: p.name, description: p.description || '' })),
        });
      }
      if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed' });

      const ownerId = await resolveOwner(req, res);
      if (!ownerId) return json(res, 503, { error: 'Teams need the database (Supabase) to be configured.' });

      if (op === 'create') return json(res, 200, { team: await teams.create(ownerId, { name: body.name, personaIds: body.personaIds }, allowedIds) });
      if (op === 'update') return json(res, 200, { team: await teams.update(ownerId, body.id, { name: body.name, personaIds: body.personaIds }, allowedIds) });
      if (op === 'delete') { await teams.remove(ownerId, body.id); return json(res, 200, { ok: true }); }
      if (op === 'add-starter') {
        const starter = catalog.teams.find((t) => t.id === String(body.id));
        return json(res, 200, { team: await teams.addStarter(ownerId, starter, allowedIds) });
      }
      return json(res, 404, { error: 'Unknown operation.' });
    } catch (err) {
      if (!err.status) console.error('teams op failed:', op, err);
      return json(res, err.status || 500, { error: err.status ? err.message : 'Something went wrong. Try again.' });
    }
  };
}
