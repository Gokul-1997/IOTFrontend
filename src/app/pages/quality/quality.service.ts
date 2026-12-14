import { Injectable } from '@angular/core';
import { MasterDataService } from '../../core/services/master-data.service';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../../environments/environment';

@Injectable({ providedIn: 'root' })
export class QualityService {

    private api = environment.apiUrl;

    constructor(private http: HttpClient, private master: MasterDataService) { }

    /** Every active machine of the company, by name. */
    getAllMachines() {
        return this.master.get('machines');
    }

    getShifts() {
        return this.master.get('masterShifts');
    }

    getDashboard(params: any) {
        return this.http.get<any>(`${this.api}/quality`, {
            params
        });
    }
    /** The lines of `kind` replace the ones saved of that kind (the other kind's
     *  come along as saved, for an API that replaces both); the totals and
     *  joined reasons go too, for an older API still. `version`: the lines the
     *  dialog opened on — the API refuses the save (409) if they changed since. */
    saveQuality(payload: { machine_id: number; shift_id: number; date: string; kind?: 'REJECT' | 'REWORK'; version?: string;
        lines?: { kind: 'REJECT' | 'REWORK'; qty: number; reason: string | null; component_id?: number | null }[];
        reject_qty: number; rework_qty: number; rejection_reason?: string; rework_reason?: string }) {
        return this.http.post<any>(`${this.api}/quality/entry`, payload);
    }
}
