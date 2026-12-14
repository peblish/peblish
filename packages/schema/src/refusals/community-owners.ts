// A community's owners stay as they are: an owner or a site admin here adds and removes
// moderators (core's community.set_moderator), but no local caller makes, changes or removes an
// owner until the website has a page for it.
export const refusals = {
  'community.owner_change_unavailable':
    "Making, changing or removing a community's owner is not available here; moderators can be added and removed.",
};
