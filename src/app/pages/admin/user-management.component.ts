import { Component, OnInit, ChangeDetectorRef, ChangeDetectionStrategy, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AdminService } from './admin.service';
import { ToastService } from '../../core/services/toast.service';
import { AuthService } from '../../core/services/auth.service';
import { AdminTabsComponent } from './admin-tabs.component';
import { ConfirmService } from '../../shared/confirm/confirm.service';
import { MEXA_TABLE } from '../../shared/table/mexa-table';
import { TableState } from '../../shared/table/table-state';
import { passwordProblem } from '../../shared/password-policy/password-policy';
import { PasswordStrengthComponent } from '../../shared/password-policy/password-strength.component';

/** An account's state in words, as its badge says it. */
const statusWord = (u: any) => (u.company_active === false ? 'Company disabled' : u.is_active ? 'Active' : 'Inactive');

@Component({
  selector: 'app-user-management',
  standalone: true,
  imports: [CommonModule, FormsModule, AdminTabsComponent, PasswordStrengthComponent, ...MEXA_TABLE],
  templateUrl: './user-management.component.html',
  changeDetection: ChangeDetectionStrategy.Default
})
export class UserManagementComponent implements OnInit {
  /** "Are you sure?" in the app's own dialog, not the browser's confirm() box. */
  private readonly confirm = inject(ConfirmService);

  users: any[] = [];
  roles: any[] = [];
  loading = false;
  usersLoaded = false;
  loadError = '';
  searchQuery = '';
  statusFilter = 'all';
  showCreateModal = false;
  showEditModal = false;
  selectedUser: any = null;

  /* The tables' headers (shared/table, 29 Oct 2026): sort any column, filter the company, role and status. */
  readonly adminTable = new TableState<any>([
    { key: 'username' },
    { key: 'company_name', filter: 'list' },
    { key: 'role', value: u => this.roleNames(u), filter: 'list' },
    { key: 'status', value: statusWord }
  ]);
  readonly userTable = new TableState<any>([
    { key: 'username' },
    { key: 'company_name', filter: 'list' },
    { key: 'roles', value: u => (u.roles || []).map((r: any) => r.role_name).join(', ') },
    { key: 'status', value: statusWord, filter: 'list' }
  ]);

  get filteredUsers(): any[] {
    if (!this.auth.isSntSuper()) return this.users;
    const query = this.searchQuery.trim().toLowerCase();
    return this.users.filter(user => {
      const matchesSearch = !query || [user.username, user.email, user.company_name]
        .some(value => String(value || '').toLowerCase().includes(query));
      const matchesStatus = this.statusFilter === 'all'
        || (this.statusFilter === 'company-disabled' && user.company_active === false)
        || (this.statusFilter === 'active' && user.company_active !== false && !!user.is_active)
        || (this.statusFilter === 'inactive' && user.company_active !== false && !user.is_active);
      return matchesSearch && matchesStatus;
    });
  }

  get activeAdmins(): number {
    return this.users.filter(user => user.company_active !== false && user.is_active).length;
  }
  get inactiveAdmins(): number {
    return this.users.filter(user => user.company_active !== false && !user.is_active).length;
  }
  get companyDisabledAdmins(): number {
    return this.users.filter(user => user.company_active === false).length;
  }

  clearFilters() {
    this.searchQuery = '';
    this.statusFilter = 'all';
  }

  createForm = {
    username: '',
    email: '',
    password: '',
    role_ids: [] as number[]
  };

  editForm = {
    username: '',
    email: '',
    password: '',
    is_active: true,
    role_ids: [] as number[]
  };

  /* The password rules (16 Dec 2026, shared/password-policy): the problem shows
     under the field after the first Create / Save press, then follows the typing. */
  private pwTried = { create: false, edit: false };

  /** What the new user's password still needs ('' once it meets every rule). */
  createPwProblem(): string {
    if (!this.pwTried.create) return '';
    const problem = passwordProblem(this.createForm.password);
    return problem ? `${problem}.` : '';
  }

  /** The same for a new password on edit; a blank one keeps the current password. */
  editPwProblem(): string {
    if (!this.pwTried.edit || !this.editForm.password) return '';
    const problem = passwordProblem(this.editForm.password, 'New password');
    return problem ? `${problem}.` : '';
  }

  private focusPassword(id: string): void {
    this.cdr.detectChanges();
    setTimeout(() => document.getElementById(id)?.focus());
  }

  constructor(
    private adminService: AdminService,
    private toastService: ToastService,
    private cdr: ChangeDetectorRef,
    public auth: AuthService
  ) {}

  ngOnInit() {
    this.loadUsers();
    /* S&T only edits each company's admin — name, email, password, active —
       so it does not need the company's roles. */
    if (this.auth.isSntSuper()) return;
    this.loadRoles();
  }

  loadUsers() {
    this.loading = true;
    this.loadError = '';
    this.cdr.detectChanges();
    this.adminService.getUsers().subscribe({
      next: res => {
        this.users = [...res];
        this.usersLoaded = true;
        this.loading = false;
        this.cdr.detectChanges();
      },
      error: () => {
        this.loadError = 'Company admins could not be loaded. Please try again.';
        this.toastService.error('Failed to load users');
        this.loading = false;
        this.cdr.detectChanges();
      }
    });
  }

  loadRoles() {
    this.adminService.getRoles().subscribe({
      next: res => {
        this.roles = [...res];
        this.cdr.detectChanges();
      },
      error: () => this.toastService.error('Failed to load roles')
    });
  }

  /** The roles on a user row, as text — for S&T, who sees them read-only. */
  roleNames(user: any): string {
    return (user?.roles || []).map((r: any) => r.role_name).join(', ') || 'No role';
  }

  /* Only a company admin creates users. A company's own admin is made with
     the company, on the Companies page; anyone else — a second full-access
     admin included — the company admin adds here. */
  openCreateModal() {
    this.createForm = {
      username: '', email: '', password: '',
      role_ids: []
    };
    this.pwTried.create = false;
    this.showCreateModal = true;
    this.cdr.detectChanges();
  }

  closeCreateModal() {
    this.showCreateModal = false;
    this.cdr.detectChanges();
  }

  isRoleSelectedForCreate(roleId: number): boolean {
    return this.createForm.role_ids.includes(roleId);
  }

  toggleRoleForCreate(roleId: number) {
    const ids = this.createForm.role_ids;
    const idx = ids.indexOf(roleId);
    this.createForm.role_ids = idx === -1 ? [...ids, roleId] : ids.filter(id => id !== roleId);
    this.cdr.detectChanges();
  }

  /* ── role selection ──────────────────────────────────────────
     One role per user, chosen from a dropdown. role_ids stays an array
     because that is what the API takes; the UI just never puts more than
     one id in it. */

  private formFor(kind: 'Create' | 'Edit') {
    return kind === 'Create' ? this.createForm : this.editForm;
  }

  selectedRoleId(kind: 'Create' | 'Edit'): number | null {
    return this.formFor(kind).role_ids[0] ?? null;
  }

  setRole(kind: 'Create' | 'Edit', roleId: number | null) {
    const form = this.formFor(kind);
    form.role_ids = roleId == null ? [] : [roleId];
    this.cdr.detectChanges();
  }

  /** One line under the dropdown saying what the choice actually means. */
  roleSummary(kind: 'Create' | 'Edit'): string {
    const role = this.roles.find(r => r.id === this.selectedRoleId(kind));
    if (!role) return 'Pick the role that matches what this person does.';
    return role.description || `${role.role_name} opens the pages set for it under Roles.`;
  }

  createUser() {
    if (!this.createForm.username.trim() || !this.createForm.email.trim() || !this.createForm.password.trim()) {
      this.toastService.error('Username, email and password are required');
      return;
    }

    // 8+ characters with an uppercase, a lowercase, a number and a special character
    this.pwTried.create = true;
    if (passwordProblem(this.createForm.password)) { this.focusPassword('um-password'); return; }

    // the API refuses a user with no role; say so before submitting
    if (!this.createForm.role_ids.length) {
      this.toastService.error('Choose a role for this user');
      return;
    }

    this.loading = true;
    this.cdr.detectChanges();

    this.adminService.createUser(this.createForm).subscribe({
      next: () => {
        this.toastService.success('User created successfully');
        this.closeCreateModal();
        this.loadUsers();
      },
      error: err => {
        this.toastService.error(err.error?.message || 'Failed to create user');
        this.loading = false;
        this.cdr.detectChanges();
      }
    });
  }

  /** The roles the user had when the form opened, to tell whether they changed. */
  private originalRoleIds: number[] = [];

  openEditModal(user: any) {
    this.selectedUser = user;
    this.originalRoleIds = (user.roles || []).map((r: any) => r.id);
    this.editForm = {
      username: user.username,
      email: user.email,
      password: '',
      is_active: user.is_active,
      role_ids: user.roles?.map((r: any) => r.id) || []
    };
    this.pwTried.edit = false;
    this.showEditModal = true;
    this.cdr.detectChanges();
  }

  closeEditModal() {
    this.showEditModal = false;
    this.selectedUser = null;
    this.cdr.detectChanges();
  }

  isRoleSelectedForEdit(roleId: number): boolean {
    return this.editForm.role_ids.includes(roleId);
  }

  toggleRoleForEdit(roleId: number) {
    const ids = this.editForm.role_ids;
    const idx = ids.indexOf(roleId);
    this.editForm.role_ids = idx === -1 ? [...ids, roleId] : ids.filter(id => id !== roleId);
    this.cdr.detectChanges();
  }

  updateUser() {
    if (!this.selectedUser) return;

    const updateData: any = {
      username: this.editForm.username,
      email: this.editForm.email,
      is_active: this.editForm.is_active
    };
    if (this.editForm.password.trim()) {
      this.pwTried.edit = true;
      if (passwordProblem(this.editForm.password)) { this.focusPassword('um-new-password-leave-blank'); return; }
      updateData.password = this.editForm.password;
    }

    this.loading = true;
    this.cdr.detectChanges();

    const doUpdate = () => {
      this.adminService.updateUser(this.selectedUser.id, updateData).subscribe({
        next: () => {
          this.toastService.success('User updated successfully');
          this.closeEditModal();
          this.loadUsers();
        },
        error: err => {
          this.toastService.error(err.error?.message || 'Failed to update user');
          this.loading = false;
          this.cdr.detectChanges();
        }
      });
    };

    /* The role was re-sent on every save, changed or not. Now it is sent only
       when it changed — and never by S&T, who sees it read-only: S&T cannot
       hand out a company's roles, so re-sending one would refuse the whole
       save and leave S&T unable even to reset a password. */
    const same = (a: number[], b: number[]) =>
      a.length === b.length && [...a].sort().every((v, i) => v === [...b].sort()[i]);
    const roleChanged = !this.auth.isSntSuper() && !same(this.originalRoleIds, this.editForm.role_ids);

    if (!roleChanged) { doUpdate(); return; }

    if (!this.editForm.role_ids.length) {
      this.toastService.error('Choose a role for this user');
      this.loading = false;
      this.cdr.detectChanges();
      return;
    }

    this.adminService.assignRolesToUser(this.selectedUser.id, this.editForm.role_ids).subscribe({
      next: () => doUpdate(),
      error: err => {
        this.toastService.error(err.error?.message || 'Role assignment failed');
        this.loading = false;
        this.cdr.detectChanges();
      }
    });
  }

  toggleUserActive(user: any) {
    this.loading = true;
    this.cdr.detectChanges();
    this.adminService.updateUser(user.id, { is_active: !user.is_active }).subscribe({
      next: () => {
        this.toastService.success(`User ${user.is_active ? 'deactivated' : 'activated'}`);
        this.loadUsers();
      },
      error: () => {
        this.toastService.error('Failed to update user status');
        this.loading = false;
        this.cdr.detectChanges();
      }
    });
  }

  async deleteUser(user: any) {
    const yes = await this.confirm.ask({
      title: `Delete the user "${user.username}"?`,
      message: 'This cannot be undone.',
      confirmText: 'Delete user',
      icon: 'delete_forever'
    });
    if (!yes) return;
    this.loading = true;
    this.cdr.detectChanges();
    this.adminService.deleteUser(user.id).subscribe({
      next: () => {
        this.toastService.success('User deleted');
        this.loadUsers();
      },
      error: () => {
        this.toastService.error('Failed to delete user');
        this.loading = false;
        this.cdr.detectChanges();
      }
    });
  }
}
