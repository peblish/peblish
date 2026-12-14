// Owned by the API's account lane. Looking an address up on another server (the resolve form and
// POST /resolve): what the lookup can come to besides the common reasons (auth.required,
// auth.email_unverified, target.not_found, target.removed).
export const refusals = {
  'resolve.paused': 'Federation is paused on this server, so it looks nothing up on another.',
  'instance.blocked': 'The address, or what it names, is on an instance this server or the person blocks.',
  'target.gone': 'The other server says the object was deleted.',
  'peer.unreachable': 'The other server did not answer in time or could not be reached.',
  'peer.invalid': 'The other server answered with something that is not a valid object.',
  'content.nsfw_rejected': 'The post is in a community flagged sensitive or NSFL, which this server does not fetch.',
  'object.unvouched': 'The object lives on another server than its community, so neither vouches for it.',
  'object.unsupported': 'The address names a kind of object this server does not show.',
  'resolve.too_large': 'The lookup needed more fetches or bytes than one lookup may use.',
  'resolve.failed': 'The lookup failed for a reason the server does not name.',
};
