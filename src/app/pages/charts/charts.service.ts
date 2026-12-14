import { Injectable } from '@angular/core';
import { MasterDataService } from '../../core/services/master-data.service';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../../environments/environment';

@Injectable({ providedIn: 'root' })
export class ChartsService {
  private api = `${environment.apiUrl}/charts`;

  constructor(private http: HttpClient, private master: MasterDataService) {}

  getMeta() {
    return this.master.get('charts');
  }

  getChartData(params: { machine_id?: number; shift_id?: number; date: string }) {
    return this.http.get<any>(`${this.api}/data`, { params: params as any });
  }

  /** One machine's timeline on a plant date: the shift asked for, or the whole production day. */
  getTimeline(machineId: number, date: string, shiftId?: number | null) {
    const params: Record<string, string | number> = { machine_id: machineId, date };
    if (shiftId) params['shift_id'] = shiftId;
    return this.http.get<any>(`${this.api}/timeline`, { params });
  }

  getPartTiming(machineId: number, shiftStartEpoch: number, shiftEndEpoch?: number, maxParts?: number) {
    const params: any = { machine_id: machineId, shift_start_epoch: shiftStartEpoch };
    if (shiftEndEpoch) params.shift_end_epoch = shiftEndEpoch;
    if (maxParts)      params.max_parts       = maxParts;
    return this.http.get<any>(`${this.api}/parts`, { params });
  }
}
