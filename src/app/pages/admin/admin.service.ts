import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';

@Injectable({
  providedIn: 'root'
})
export class AdminService {
  private baseUrl = environment.apiUrl;

  constructor(private http: HttpClient) {}

  // ========== USERS ==========
  getUsers(): Observable<any> {
    return this.http.get(`${this.baseUrl}/users`);
  }

  getUserById(id: string | number): Observable<any> {
    return this.http.get(`${this.baseUrl}/users/${id}`);
  }

  createUser(data: any): Observable<any> {
    return this.http.post(`${this.baseUrl}/users`, data);
  }

  updateUser(id: string | number, data: any): Observable<any> {
    return this.http.put(`${this.baseUrl}/users/${id}`, data);
  }

  deleteUser(id: string | number): Observable<any> {
    return this.http.delete(`${this.baseUrl}/users/${id}`);
  }

  // ========== COMPANIES (for dropdown) ==========
  getCompanies(): Observable<any> {
    return this.http.get(`${this.baseUrl}/companies`);
  }

  // ========== ROLES ==========
  private roleScope(companyId?: number) {
    return companyId === undefined ? {} : { params: { company_id: companyId } };
  }

  getRoles(companyId?: number): Observable<any> {
    return this.http.get(`${this.baseUrl}/roles`, this.roleScope(companyId));
  }

  getRoleMembers(companyId: number): Observable<any> {
    return this.http.get(`${this.baseUrl}/roles/members`, this.roleScope(companyId));
  }

  getRoleById(id: string | number): Observable<any> {
    return this.http.get(`${this.baseUrl}/roles/${id}`);
  }

  createRole(data: any, companyId?: number): Observable<any> {
    return this.http.post(`${this.baseUrl}/roles`, data, this.roleScope(companyId));
  }

  updateRole(id: string | number, data: any): Observable<any> {
    return this.http.put(`${this.baseUrl}/roles/${id}`, data);
  }

  /** Copy a default role (or one of the company's own) into a new company role. */
  copyRole(id: string | number, data: { role_name: string }, companyId?: number): Observable<any> {
    return this.http.post(`${this.baseUrl}/roles/${id}/copy`, data, this.roleScope(companyId));
  }

  deleteRole(id: string | number, companyId?: number): Observable<any> {
    return this.http.delete(`${this.baseUrl}/roles/${id}`, this.roleScope(companyId));
  }

  assignRolesToUser(userId: string | number, roleIds: number[], companyId?: number): Observable<any> {
    return this.http.post(`${this.baseUrl}/roles/assign/${userId}`, { role_ids: roleIds }, this.roleScope(companyId));
  }

  // ========== PERMISSIONS ==========
  getPermissions(): Observable<any> {
    return this.http.get(`${this.baseUrl}/roles/permissions/list`);
  }

  assignPermissionsToRole(roleId: string | number, permissionIds: number[], companyId?: number): Observable<any> {
    return this.http.put(`${this.baseUrl}/roles/${roleId}/permissions`, { permission_ids: permissionIds }, this.roleScope(companyId));
  }

  // ========== PAGE PERMISSIONS ==========
  getPagePermissions(companyId?: number): Observable<any> {
    return this.http.get(`${this.baseUrl}/roles/pages/list`, this.roleScope(companyId));
  }

}
