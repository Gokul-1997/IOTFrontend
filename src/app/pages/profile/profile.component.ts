import { ChangeDetectorRef, Component, DestroyRef, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AuthService } from '../../core/services/auth.service';
import { ToastService } from '../../core/services/toast.service';
import { PictureService } from '../../core/services/picture.service';
import { PhotoCropService, croppedNote } from '../../shared/photo-crop/photo-crop.service';
import { photoInputProblem } from '../../shared/photo-crop/photo-crop.specs';
import { NO_PERSON, StoredImageDirective } from '../../shared/stored-image.directive';

/**
 * Every authenticated user's own account page.
 * Profile details are read-only and managed through administration.
 * Users can change their password in a separate dialog.
 */
@Component({
  selector: 'app-profile',
  standalone: true,
  imports: [CommonModule, FormsModule, StoredImageDirective],
  templateUrl: './profile.component.html',
  styles: [`
    .prof-dl { display: grid; gap: 1rem 1.5rem; grid-template-columns: repeat(2, minmax(12rem, 1fr)); margin: 0; font-size: .9rem; }
    .prof-dl dt { color: var(--mexa-ink-3); font-size: .8rem; }
    .prof-dl dd { margin: .15rem 0 0; color: var(--mexa-ink); font-weight: 600; overflow-wrap: anywhere; }
    .prof-help { margin: 1.5rem 0 0; color: var(--mexa-ink-3); font-size: .85rem; line-height: 1.5; }
    .prof-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: .5rem; margin-top: 1rem; }
    .prof-retry { margin-top: .75rem; }
    .prof-picture { display: flex; align-items: center; gap: 1.25rem; flex-wrap: wrap; }
    .prof-picture-frame { flex: none; width: 5.5rem; height: 5.5rem; border-radius: 50%; overflow: hidden; display: grid; place-items: center;
      background: var(--mexa-navy, #2b3990); color: #fff; font-size: 2rem; font-weight: 700; border: 1px solid var(--mexa-rule, #cbd5e1); }
    .prof-picture-frame img { width: 100%; height: 100%; object-fit: cover; }
    .prof-picture-body { display: grid; gap: .4rem; min-width: 12rem; flex: 1; }
    .prof-picture-body h2 { margin: 0; font-size: 1rem; font-weight: 700; color: var(--mexa-ink); }
    .prof-picture-body p { margin: 0; color: var(--mexa-ink-3); font-size: .85rem; }
    .prof-pick { position: relative; cursor: pointer; }
    .prof-pick input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
    .prof-pick:focus-within { outline: 2px solid var(--mexa-blue, #2563eb); outline-offset: 2px; }
    .prof-pick.is-disabled { opacity: .6; pointer-events: none; }
  `]
})
export class ProfileComponent implements OnInit {

  loading = true;
  errorMsg = '';
  profile: any = null;

  /* ── change password ── */
  showPassword = false;
  pwForm = { current_password: '', new_password: '', confirm_password: '' };
  changingPw = false;
  pwErr = '';

  /* ── the company's picture (3 Dec 2026, the user: "profile picture of the customer company") ── */
  companyLogo = '';
  savingPicture = false;
  pictureError = '';
  /** what was saved, after it was framed and made small */
  pictureNote = '';
  readonly noPerson = NO_PERSON;
  private readonly crop = inject(PhotoCropService);
  private gone = false;

  constructor(private auth: AuthService, private toast: ToastService, private cdr: ChangeDetectorRef,
              private pictures: PictureService) {
    inject(DestroyRef).onDestroy(() => { this.gone = true; });
  }

  /** A company admin sets the company's picture; everyone of the company sees it in the header. */
  get canSetPicture(): boolean { return !this.auth.isSntSuper() && !!this.auth.getCompanyId() && this.auth.isCompanyAdmin(); }

  /**
   * A picture is chosen, then framed in the circle and made small
   * (PhotoCropService, 3 Dec 2026), then uploaded and set at once. Cancel in
   * the framing keeps the current picture.
   */
  async onPictureSelect(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file || this.savingPicture) return;
    this.pictureError = photoInputProblem(file);
    this.pictureNote = '';
    if (this.pictureError) { this.cdr.markForCheck(); return; }
    const picture = await this.crop.open(file, 'company');
    if (!picture || this.gone) return;
    this.savingPicture = true;
    this.cdr.markForCheck();
    this.pictures.upload('company', picture.file).subscribe({
      next: res => this.savePicture(res.fileUrl, 'Company picture updated', croppedNote(picture)),
      error: (err: any) => this.pictureFailed(err, 'The picture could not be uploaded. Try again.')
    });
  }

  removePicture(): void {
    if (this.savingPicture) return;
    this.pictureError = '';
    this.pictureNote = '';
    this.savingPicture = true;
    this.cdr.markForCheck();
    this.savePicture(null, 'Company picture removed');
  }

  private savePicture(url: string | null, done: string, note = ''): void {
    this.pictures.setCompanyPicture(url).subscribe({
      next: res => {
        this.savingPicture = false;
        this.pictureNote = note;
        this.companyLogo = res?.data?.logo_url || '';
        this.auth.patchUser({ company_logo_url: this.companyLogo || null });     // the header follows at once
        this.toast.success(done);
        this.cdr.markForCheck();
      },
      error: (err: any) => this.pictureFailed(err, 'The picture could not be saved. Try again.')
    });
  }

  private pictureFailed(err: any, fallback: string): void {
    this.savingPicture = false;
    this.pictureError = err?.error?.message || fallback;
    this.cdr.markForCheck();
  }

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading = true;
    this.errorMsg = '';
    this.cdr.markForCheck();
    this.auth.getMyProfile().subscribe({
      next: (res: any) => {
        this.profile = res.data;
        this.companyLogo = res.data?.company_logo_url || '';
        this.loading = false;
        this.cdr.markForCheck();
      },
      error: (err: any) => {
        this.loading = false;
        this.errorMsg = err?.error?.message || 'Unable to load your profile.';
        this.cdr.markForCheck();
      }
    });
  }

  openPassword(): void {
    this.pwForm = { current_password: '', new_password: '', confirm_password: '' };
    this.pwErr = '';
    this.showPassword = true;
  }

  closePassword(): void {
    this.showPassword = false;
    this.pwForm = { current_password: '', new_password: '', confirm_password: '' };
    this.pwErr = '';
  }

  changePassword(): void {
    if (this.changingPw) return;
    this.pwErr = '';

    if (!this.pwForm.current_password || !this.pwForm.new_password) {
      this.pwErr = 'Enter your current password and a new one.';
      return;
    }
    if (this.pwForm.new_password !== this.pwForm.confirm_password) {
      this.pwErr = 'New password and confirmation do not match.';
      return;
    }
    if (this.pwForm.new_password.length < 8) {
      this.pwErr = 'New password must be at least 8 characters.';
      return;
    }

    this.changingPw = true;
    this.cdr.markForCheck();

    this.auth.changeMyPassword(this.pwForm.current_password, this.pwForm.new_password).subscribe({
      next: () => {
        this.changingPw = false;
        this.closePassword();
        this.toast.success('Password changed');
        this.cdr.markForCheck();
      },
      error: (err: any) => {
        this.changingPw = false;
        this.pwErr = err?.error?.message || 'Could not change password. Try again.';
        this.cdr.markForCheck();
      }
    });
  }

  /** The role the header shows — the person's role, not the coarse
   *  user_type ("company_user" is every company account, admin included). */
  roleLabel(userType: string): string {
    const roles = this.auth.getRoles();
    if (userType === 'snt_super' || roles.includes('SNT_SUPER')) return 'S&T Super Admin';
    if (roles.includes('COMPANY_ADMIN') || roles.includes('ADMIN')) return 'Company Admin';
    const raw = roles[0] || userType;
    if (!raw) return '--';
    return raw.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
  }
}
