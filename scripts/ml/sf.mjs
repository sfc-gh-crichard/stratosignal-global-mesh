// Minimal Snowflake SQL API client for the ML scripts. Uses the role-restricted app PAT in .env.local
// (MESH_SNOWFLAKE_HOST, MESH_PAT, MESH_ROLE, MESH_WAREHOUSE): run with `node --env-file=.env.local scripts/ml/<script>.mjs`.
export async function sql(statement, bindings) {
  const { MESH_SNOWFLAKE_HOST: host, MESH_PAT: pat, MESH_ROLE: role, MESH_WAREHOUSE: warehouse } = process.env;
  if (!host || !pat) throw new Error('Run with node --env-file=.env.local (needs MESH_SNOWFLAKE_HOST and MESH_PAT)');
  const r = await fetch(`https://${host}/api/v2/statements`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${pat}`,
      'X-Snowflake-Authorization-Token-Type': 'PROGRAMMATIC_ACCESS_TOKEN',
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ statement, bindings, timeout: 120, warehouse, role }),
  });
  const body = await r.json();
  if (!r.ok) throw new Error(`${r.status} ${body.message ?? JSON.stringify(body).slice(0, 300)}`);
  if (body.resultSetMetaData?.partitionInfo?.length > 1) throw new Error('Result spans multiple partitions; narrow the query');
  return { rows: body.data ?? [], cols: (body.resultSetMetaData?.rowType ?? []).map((c) => c.name), queryId: body.statementHandle };
}
