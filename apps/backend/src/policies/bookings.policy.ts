export class BookingsPolicy {
  private static cleanRoles(user: any): string[] {
    if (!user || !user.roles) return [];
    return user.roles.map((r: any) => {
      const raw = typeof r === 'string' ? r : r?.name || '';
      return raw.toUpperCase().replace(/[\s_-]+/g, '');
    });
  }

  static isAdmin(user: any): boolean {
    const roles = this.cleanRoles(user);
    return roles.some((r) => ['SUPERADMIN', 'ADMIN', 'ADMINISTRATOR', 'ROOT'].includes(r));
  }

  static isManager(user: any): boolean {
    if (this.isAdmin(user)) return false;
    const roles = this.cleanRoles(user);
    return roles.some((r) => ['MANAGER', 'BRANCHMANAGER', 'FLIGHTEXECUTIVE'].includes(r));
  }

  static isFlightExecutive(user: any): boolean {
    if (!user) return false;
    const roles = this.cleanRoles(user);
    return roles.some((r) => r === 'FLIGHTEXECUTIVE');
  }

  static isAgent(user: any): boolean {
    if (this.isAdmin(user) || this.isManager(user)) return false;
    const roles = this.cleanRoles(user);
    return roles.some((r) => r.includes('AGENT'));
  }

  static isOwner(user: any, booking: any): boolean {
    if (!user || !booking) return false;
    if (booking.createdById && booking.createdById === user.id) return true;
    if (booking.assignedToId && booking.assignedToId === user.id) return true;
    if (booking.userId && booking.userId === user.id) return true;
    if (user.agentId && booking.agentId && booking.agentId === user.agentId) return true;
    if (user.email && booking.agent?.email && user.email.toLowerCase() === booking.agent.email.toLowerCase()) return true;
    return false;
  }

  private static hasPermission(user: any, requiredPerm: string): boolean {
    if (!user || !Array.isArray(user.permissions)) return false;
    const perms: string[] = user.permissions;
    if (perms.includes('*') || perms.includes('all')) return true;
    if (perms.includes(requiredPerm)) return true;
    const [module] = requiredPerm.split(':');
    if (module && perms.includes(`${module}:*`)) return true;
    return false;
  }

  static isLocked(booking: any): boolean {
    if (!booking) return false;
    return booking.lockedStatus === 'LOCKED' || booking.isLocked === true;
  }

  static canViewAll(user: any): boolean {
    if (!user) return false;
    if (this.hasPermission(user, 'bookings:read') || this.hasPermission(user, 'bookings:edit_any')) {
      return true;
    }
    const roles = this.cleanRoles(user);
    return roles.some((r) =>
      ['SUPERADMIN', 'ADMIN', 'ADMINISTRATOR', 'ROOT', 'MANAGER', 'BRANCHMANAGER', 'FLIGHTEXECUTIVE', 'AGENT', 'TRAVELAGENT'].includes(r)
    );
  }

  static canView(user: any, booking: any): boolean {
    if (!user) return false;
    if (this.canViewAll(user)) return true;
    return this.isOwner(user, booking);
  }

  static canCreate(user: any): boolean {
    if (!user) return false;
    if (this.hasPermission(user, 'bookings:create')) return true;
    return this.canViewAll(user);
  }

  static canLock(user: any): boolean {
    if (!user) return false;
    return this.isAdmin(user) || this.hasPermission(user, 'bookings:lock');
  }

  /**
   * Admins, users with dynamic PBAC 'bookings:edit_any' permission (on non-locked bookings),
   * or the non-locked Booking Owner can edit/modify general booking details,
   * passengers, accommodations, transports, visas, and payments.
   * Locked bookings are strictly view-only for non-admins.
   */
  static canEdit(user: any, booking: any): boolean {
    if (!user || !booking) return false;
    if (this.isAdmin(user)) return true;

    // Locked bookings cannot be edited by non-admins
    if (this.isLocked(booking)) return false;

    // Dynamic PBAC: users granted 'bookings:edit_any' (e.g., Manager) can edit any non-locked booking
    if (this.hasPermission(user, 'bookings:edit_any')) return true;

    // Booking owners can edit their own bookings
    return this.isOwner(user, booking);
  }

  /**
   * Flight editing permissions:
   * Admins, users with 'bookings:edit_any' or 'flights:manage', Flight Executives,
   * or non-locked Booking Owner.
   */
  static canEditFlights(user: any, booking: any): boolean {
    if (!user || !booking) return false;
    if (this.isAdmin(user)) return true;

    // Locked bookings cannot be edited by non-admins
    if (this.isLocked(booking)) return false;

    // Dynamic PBAC: edit_any or flights:manage, or Flight Executive role
    if (
      this.hasPermission(user, 'bookings:edit_any') ||
      this.hasPermission(user, 'flights:manage') ||
      this.isFlightExecutive(user)
    ) {
      return true;
    }

    // Booking owner can add/edit flights
    return this.isOwner(user, booking);
  }

  /**
   * Financial Privacy: Only Admins, Managers, and the Booking Owner can see margins/profits.
   * Flight Executives are strictly prohibited from viewing agent margins or profits.
   * Other agents viewing this booking have margins and profits hidden.
   */
  static canViewMarginProfit(user: any, booking: any): boolean {
    if (!user || !booking) return false;
    if (this.isFlightExecutive(user)) return false;
    if (this.isAdmin(user) || this.isManager(user)) return true;
    return this.isOwner(user, booking);
  }

  static canDelete(user: any, booking: any): boolean {
    // Nobody can permanently hard-delete bookings
    return false;
  }

  static canAssign(user: any): boolean {
    return this.isAdmin(user) || this.isManager(user) || this.hasPermission(user, 'bookings:edit_any');
  }

  static canFinalizeMargin(user: any): boolean {
    return this.isAdmin(user);
  }

  /**
   * Installment Plan Ownership:
   * Admins, users with 'bookings:edit_any', or the booking's assigned agent can manage installments.
   */
  static canManageInstallments(user: any, booking: any): boolean {
    if (!user || !booking) return false;
    if (this.isAdmin(user)) return true;
    if (this.isLocked(booking)) return false;
    if (this.hasPermission(user, 'bookings:edit_any')) return true;
    return this.isOwner(user, booking);
  }
}
