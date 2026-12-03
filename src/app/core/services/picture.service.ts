import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';

/** What a picture may be, as the API checks it: JPEG, PNG or WebP, up to 5 MB. */
export const PICTURE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const PICTURE_MAX_BYTES = 5 * 1024 * 1024;

/** Why a chosen file cannot be a picture, or '' when it can. */
export function pictureProblem(file: File | null | undefined): string {
  if (!file) return 'Choose an image.';
  if (!PICTURE_TYPES.includes(file.type) || !file.size || file.size > PICTURE_MAX_BYTES) return 'Choose a JPG, PNG or WebP image up to 5 MB.';
  return '';
}

/*
 * Operator photos and the company's picture (3 Dec 2026, the user: "operator
 * photo needs to be in the software", "profile picture of the customer
 * company"). A picture is uploaded first — saved privately on the server, for
 * this company — and its reference then saved on the operator or the company.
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
