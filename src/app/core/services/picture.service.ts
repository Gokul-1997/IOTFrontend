import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';

/*
 * Operator photos and the company's picture (3 Dec 2026, the user: "operator
 * photo needs to be in the software", "profile picture of the customer
 * company"). A picture is framed and made small first (shared/photo-crop),
 * then uploaded — saved privately on the server, for this company — and its
 * reference then saved on the operator or the company.
 */
@Injectable({ providedIn: 'root' })
export class PictureService {
  private api = environment.apiUrl;

  constructor(private http: HttpClient) {}

  /** Upload an operator photo or the company picture; the answer's fileUrl is its reference. */
  upload(kind: 'operators' | 'company', file: File): Observable<{ fileUrl: string }> {
    const body = new FormData();
    body.append('file', file);
    return this.http.post<{ fileUrl: string }>(`${this.api}/upload/${kind}`, body);
  }

  /** Set (or with null, remove) the company's picture — its company admin. */
  setCompanyPicture(logoUrl: string | null): Observable<{ success: boolean; data: { logo_url: string | null } }> {
    return this.http.put<any>(`${this.api}/companies/me/picture`, { logo_url: logoUrl });
  }
}
