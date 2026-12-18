import { Injectable } from '@angular/core';
import { MasterDataService } from '../../core/services/master-data.service';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';

export interface BreakdownSnapshot {
  total: number;
  page?: number;
  totalPages?: number;
  data?: Array<{
    machine_id: number;
    machine_serial_no: string;
    ticket_count: number;
    ticket_id: string | null;
    title: string | null;
    status: string | null;
    alarm_count: number;
    alarm_id: string | null;
    alarm_type: string | null;
    alarm_code: string | null;
    started_at: string | null;
  }>;
}

/* Phase 2 · Screen 4 — Periodic Maintenance.
   Shares charts/meta with Screens 1–3 so every dashboard offers the same
   machine list rather than four subtly different ones. */
@Injectable({ providedIn: 'root' })
export class PeriodicDashboardService {

  private api = environment.apiUrl;

  constructor(private http: HttpClient, private master: MasterDataService) {}

  getMeta(): Observable<any> {
    return this.master.get('charts');
  }

  getPeriodic(params: {
    machine_id?: number | null;
    search?: string;
    status?: string;
    /** 'overdue' | 'today' (the due date) | 'completed' (done) — from a tile or an Attention row. */
    due?: string;
    page?: number;
    limit?: number;
    /** Which parts: 'kpis', 'charts', 'table', comma-separated (Backend dashboard/parts.js). */
    part?: string;
    /** The tickets table's header: sort, dir, f_<column> (shared/table). */
    table?: Record<string, string>;
  }): Observable<any> {
    const query: any = { ...(params.table || {}) };
    if (params.machine_id) query.machine_id = params.machine_id;
    if (params.search)     query.search     = params.search;
    if (params.status)     query.status     = params.status;
    if (params.due)        query.due        = params.due;
    if (params.page)       query.page       = params.page;
    if (params.limit)      query.limit      = params.limit;
    // which parts of the dashboard: the tiles, the charts, the tables (Backend dashboard/parts.js)
    if (params.part)       query.part       = params.part;
    return this.http.get<any>(`${this.api}/dashboard/periodic`, { params: query });
  }

  getBreakdowns(machine: number | null, page: number | null, limit: number) {
    const params: Record<string, string | number> = page ? { page, limit } : { count: 'true' };
    if (machine) params['machine_id'] = machine;
    return this.http.get<{ data: BreakdownSnapshot }>(`${this.api}/dashboard/preventive/breakdowns`, { params });
  }

  /* ── the plan itself ── */

  getSchedules(machineId?: number | null): Observable<any> {
    const params: any = {};
    if (machineId) params.machine_id = machineId;
    return this.http.get<any>(`${this.api}/dashboard/periodic/schedules`, { params });
  }

  saveSchedule(schedule: any): Observable<any> {
    return this.http.post<any>(`${this.api}/dashboard/periodic/schedules`, schedule);
  }

  deleteSchedule(id: number): Observable<any> {
    return this.http.delete<any>(`${this.api}/dashboard/periodic/schedules/${id}`);
  }

  /** Raise the occurrences due now instead of waiting for the next cron tick. */
  runEngine(): Observable<any> {
    return this.http.post<any>(`${this.api}/dashboard/periodic/run`, {});
  }

  /**
   * Download an export.
   *
   * responseType 'blob' matters: the default JSON parse would corrupt an
   * xlsx body before it ever reached the browser's save dialog.
   */
  exportAs(format: 'xlsx' | 'csv' | 'pdf', params: {
    machine_id?: number | null; search?: string; status?: string; due?: string; table?: Record<string, string>;
  }): Observable<Blob> {
    const query: any = { ...(params.table || {}) };
    if (params.machine_id) query.machine_id = params.machine_id;
    if (params.search)     query.search     = params.search;
    if (params.status)     query.status     = params.status;
    // the file matches the list on screen, a tile's or Attention row's narrowing included
    if (params.due)        query.due        = params.due;
    return this.http.get(`${this.api}/dashboard/periodic/export/${format}`,
      { params: query, responseType: 'blob' });
  }
}
