import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';

/** A machine and what an hour of it costs, in rupees (null: not set). */
export interface HourRate {
  id: number;
  machine_serial_no: string;
  model: string | null;
  hour_rate: number | null;
}

/** Master → Machine Hour Rates (page:hour-rates): GET lists, PUT saves every change at once. */
@Injectable({ providedIn: 'root' })
export class HourRatesService {
  private api = `${environment.apiUrl}/hour-rates`;

  constructor(private http: HttpClient) {}

  list(): Observable<{ data: HourRate[] }> {
    return this.http.get<{ data: HourRate[] }>(this.api);
  }

  /** All saved or none: a machine not found undoes the rest (404). */
  save(rates: { id: number; hour_rate: number | null }[]): Observable<{ data: HourRate[]; message?: string }> {
    return this.http.put<{ data: HourRate[]; message?: string }>(this.api, { rates });
  }
}
