// Docker Engine endpoints DockElement may call. The main server exposes
// PUBLIC_RULES to the browser; edge agents additionally accept INTERNAL_RULES,
// which the main server uses for logs, stats, pulls and container creation.
const ID = '[A-Za-z0-9][A-Za-z0-9_.-]{0,127}';

export const PUBLIC_RULES = [
  ['GET', /^\/info$/],
  ['GET', /^\/version$/],
  ['GET', /^\/system\/df$/],
  ['GET', /^\/containers\/json$/],
  ['GET', new RegExp(`^/containers/${ID}/json$`)],
  ['GET', new RegExp(`^/containers/${ID}/top$`)],
  ['POST', new RegExp(`^/containers/${ID}/(start|stop|restart|kill|pause|unpause)$`)],
  ['DELETE', new RegExp(`^/containers/${ID}$`)],
  ['GET', /^\/images\/json$/],
  ['GET', /^\/images\/[^?#]{1,300}\/json$/],
  ['DELETE', /^\/images\/[^?#]{1,300}$/],
  ['POST', /^\/images\/prune$/],
  ['POST', /^\/containers\/prune$/],
  ['GET', /^\/networks$/],
  ['GET', new RegExp(`^/networks/${ID}$`)],
  ['POST', /^\/networks\/create$/],
  ['DELETE', new RegExp(`^/networks/${ID}$`)],
  ['POST', new RegExp(`^/networks/${ID}/(connect|disconnect)$`)],
  ['POST', /^\/networks\/prune$/],
  ['GET', /^\/volumes$/],
  ['GET', new RegExp(`^/volumes/${ID}$`)],
  ['POST', /^\/volumes\/create$/],
  ['DELETE', new RegExp(`^/volumes/${ID}$`)],
  ['POST', /^\/volumes\/prune$/],
];

export const INTERNAL_RULES = [
  ['GET', /^\/_ping$/],
  ['GET', new RegExp(`^/containers/${ID}/logs$`)],
  ['GET', new RegExp(`^/containers/${ID}/stats$`)],
  ['POST', /^\/containers\/create$/],
  ['POST', /^\/images\/create$/],
  // stack migration: copy volume / bind-mount data through helper containers
  ['GET', new RegExp(`^/containers/${ID}/archive$`)],
  ['HEAD', new RegExp(`^/containers/${ID}/archive$`)],
  ['PUT', new RegExp(`^/containers/${ID}/archive$`)],
];

export const isAllowed = (rules, method, apiPath) => rules.some(([m, re]) => m === method && re.test(apiPath));
