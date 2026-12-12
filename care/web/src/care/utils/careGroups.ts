// Care range group ids:
//   CARE:<subjectId>            shared care, applies to every ward
//   CARE:<subjectId>~<wardId>   individual care of a single ward
// Subject ids are `self:`, `other:` or `caregiver:` prefixed UUIDs, so `~`
// never appears in them.
const CARE_PREFIX = 'CARE:';
const WARD_SEPARATOR = '~';

export const careGroupId = (subjectId: string, wardId?: string | null) =>
  wardId
    ? `${CARE_PREFIX}${subjectId}${WARD_SEPARATOR}${wardId}`
    : `${CARE_PREFIX}${subjectId}`;

export function parseCareGroup(
  groupId: string,
): { subjectId: string; wardId: string | null } | null {
  if (!groupId.startsWith(CARE_PREFIX)) return null;
  const body = groupId.slice(CARE_PREFIX.length);
  const separator = body.indexOf(WARD_SEPARATOR);
  return separator < 0
    ? { subjectId: body, wardId: null }
    : {
        subjectId: body.slice(0, separator),
        wardId: body.slice(separator + 1) || null,
      };
}

// Caregiver subject of a care group id (legacy `ALTERNATING` = the owner).
export const careSubjectOf = (groupId: string, selfSubjectId: string) =>
  groupId === 'ALTERNATING'
    ? selfSubjectId
    : (parseCareGroup(groupId)?.subjectId ?? selfSubjectId);

// Whether a care event applies to the given ward (shared care applies to all).
export const careAppliesToWard = (groupId: string, wardId: string | null) => {
  const ward = groupId === 'ALTERNATING' ? null : parseCareGroup(groupId)?.wardId;
  return !ward || !wardId || ward === wardId;
};
