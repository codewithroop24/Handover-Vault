/**
 * Role-based access control (mirrored in backend/src/lib/rbac.py).
 * Groups: Admin / SocietyAdmin, OutgoingLead, IncomingLead, Member, FacultyAdvisor
 */

function isAdmin(group) {
  return group === 'Admin' || group === 'SocietyAdmin';
}

function sameSociety(user, resource) {
  if (!user?.societyId || !resource?.societyId) return true;
  if (user.group === 'FacultyAdvisor') return true;
  return user.societyId === resource.societyId;
}

/**
 * Check whether user may perform action on resource.
 * @param {{ id: string, group: string, societyId?: string } | null | undefined} user
 * @param {string} action
 * @param {any} [resource]
 * @returns {boolean}
 */
export function can(user, action, resource = null) {
  if (!user || !user.group) return false;
  const g = user.group;
  if (resource && !sameSociety(user, resource)) return false;

  switch (action) {
    case 'handover:view': {
      if (!resource) return true;
      if (resource.status === 'draft') {
        return isAdmin(g) || resource.fromUserId === user.id;
      }
      if (isAdmin(g) || g === 'FacultyAdvisor') return true;
      if (g === 'OutgoingLead') {
        return resource.fromUserId === user.id || resource.status !== 'draft';
      }
      if (g === 'IncomingLead') {
        return resource.toUserId === user.id;
      }
      if (g === 'Member') {
        return resource.status === 'accepted';
      }
      return false;
    }

    case 'handover:create':
      return isAdmin(g) || g === 'OutgoingLead';

    case 'handover:edit': {
      if (!resource || resource.locked) return false;
      if (isAdmin(g)) return resource.status === 'draft' || resource.status === 'sent';
      if (g === 'OutgoingLead') {
        return resource.fromUserId === user.id && resource.status === 'draft';
      }
      return false;
    }

    case 'handover:delete': {
      if (!resource || resource.locked || resource.status !== 'draft') return false;
      return isAdmin(g) || (g === 'OutgoingLead' && resource.fromUserId === user.id);
    }

    case 'handover:clarify': {
      if (!resource || resource.locked || resource.status !== 'received') return false;
      return isAdmin(g) || resource.toUserId === user.id;
    }

    case 'document:upload': {
      if (!resource || resource.locked) return false;
      return (
        isAdmin(g) ||
        (g === 'OutgoingLead' && resource.fromUserId === user.id && resource.status === 'draft')
      );
    }

    case 'document:delete': {
      if (!resource || resource.locked || resource.status !== 'draft') return false;
      return isAdmin(g) || (g === 'OutgoingLead' && resource.fromUserId === user.id);
    }

    case 'memory:view':
      if (!resource) return true;
      if (resource.visibility === 'leadership' && g === 'Member') return false;
      return true;

    case 'memory:create':
    case 'memory:edit':
      return isAdmin(g) || g === 'OutgoingLead' || g === 'Member';

    case 'memory:archive':
      if (!resource) return isAdmin(g);
      return isAdmin(g) || (g === 'OutgoingLead' && resource.authorId === user.id);

    case 'checklist:view':
      return true;

    case 'checklist:manage':
      return isAdmin(g) || g === 'OutgoingLead';

    case 'checklist:template':
      return isAdmin(g);

    case 'vendor:view':
      return true;

    case 'vendor:manage':
      return isAdmin(g) || g === 'OutgoingLead';

    case 'vendor:interact':
      return isAdmin(g) || g === 'OutgoingLead' || g === 'IncomingLead';

    case 'vendor:link': {
      if (!resource || resource.locked) return false;
      return (
        isAdmin(g) ||
        (g === 'OutgoingLead' && resource.fromUserId === user.id && resource.status === 'draft')
      );
    }

    case 'task:create':
    case 'task:edit': {
      if (!resource || resource.locked) return false;
      return (
        isAdmin(g) ||
        (g === 'OutgoingLead' && resource.fromUserId === user.id && resource.status === 'draft')
      );
    }

    case 'task:status': {
      if (!resource) return false;
      const handover = resource.handover || null;
      const task = resource.task || resource;
      if (handover && handover.locked) return false;
      if (isAdmin(g)) return true;
      if (g === 'FacultyAdvisor') return false;
      if (task.assigneeId === user.id) return true;
      if (g === 'OutgoingLead' && handover && handover.fromUserId === user.id && handover.status === 'draft') {
        return true;
      }
      return false;
    }

    case 'secretRef:view':
      return g !== 'Member';

    case 'secretRef:manage':
      return isAdmin(g) || g === 'OutgoingLead';

    case 'audit:view':
      return isAdmin(g) || g === 'FacultyAdvisor';

    case 'members:manage':
      return isAdmin(g);

    case 'ai:use':
      return resource ? can(user, 'handover:view', resource) : true;

    default:
      return false;
  }
}
