import { ChangeDetectorRef, Component, DestroyRef, ElementRef, LOCALE_ID, OnInit, ViewChild, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AuthService } from '../../core/services/auth.service';
import { ToastService } from '../../core/services/toast.service';
import { PictureService } from '../../core/services/picture.service';
import { ConfirmService } from '../../shared/confirm/confirm.service';
import { PhotoCropService, croppedNote } from '../../shared/photo-crop/photo-crop.service';
import { PHOTO_SPECS, photoInputProblem } from '../../shared/photo-crop/photo-crop.specs';
import { StateComponent } from '../../shared/state/state.component';
import { initialsOf } from '../../shared/initials';
import { NO_PERSON, StoredImageDirective } from '../../shared/stored-image.directive';
import { AccountKind, accountKind, roleLabel } from '../../shared/account-role';
import { PasswordStrengthComponent } from '../../shared/password-policy/password-strength.component';
import {
  PASSWORD_MIN, PasswordDraft, PasswordField,
  dayLabel, managedNote, passwordChecks, passwordProblems, plantLabel, roleIcon, whenLabel
} from './profile.view';

const EMPTY_DRAFT = (): PasswordDraft => ({ current_password: '', new_password: '', confirm_password: '' });

/**
 * Every signed-in person's own account page.
 *
 * 7 Dec 2026, the user: "profile page more professional, high-level
 * industrial standard". The page reads like an account record: who you are
 * (name, role, company and plant) at the top, then the details as a record
 * sheet saying who manages them, sign-in and security (the password, the
 * last sign-in, when the account was made), and, for a company admin, the
 * company picture. Details stay read-only; they are managed in
 * administration (PATCH /auth/me refuses them).
 *
 * The page's rules are in styles/_profile.scss.
 */
@Component({
  selector: 'app-profile',
  standalone: true,
  imports: [CommonModule, FormsModule, StoredImageDirective, StateComponent, PasswordStrengthComponent],
  templateUrl: './profile.component.html'
})
export class ProfileComponent implements OnInit {

  loading = true;
  errorMsg = '';
  profile: any = null;

  /* ── change password ── */
  showPassword = false;
  pwForm: PasswordDraft = EMPTY_DRAFT();
  changingPw = false;
  /** a problem the server found that is not one field's (shown at the top of the dialog) */
  pwErr = '';
  /** "Current password is incorrect", from the server, until that field is edited */
  pwCurrentWrong = '';
  /** field problems show after the first Change password press, then follow the typing */
  pwSubmitted = false;
  /** which fields show their text instead of dots */
  pwVisible: Record<PasswordField, boolean> = { current: false, new: false, confirm: false };
  capsLock = false;
  readonly passwordMin = PASSWORD_MIN;
  @ViewChild('pwFormEl') private pwFormEl?: ElementRef<HTMLFormElement>;

  /* ── the company's picture (3 Dec 2026, the user: "profile picture of the customer company") ── */
  companyLogo = '';
  savingPicture = false;
  pictureError = '';
  /** what was saved, after it was framed and made small */
  pictureNote = '';
  readonly pictureSide = PHOTO_SPECS.company.maxWidth;
  readonly noPerson = NO_PERSON;

  private readonly crop = inject(PhotoCropService);
  private readonly confirm = inject(ConfirmService);
  private readonly locale = inject(LOCALE_ID);
  private gone = false;

  constructor(private auth: AuthService, private toast: ToastService, private cdr: ChangeDetectorRef,
              private pictures: PictureService) {
    inject(DestroyRef).onDestroy(() => { this.gone = true; });
  }

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading = true;
    this.errorMsg = '';
    this.cdr.markForCheck();
    this.auth.getMyProfile().subscribe({
      next: (res: any) => {
        this.profile = res?.data || null;
        this.companyLogo = this.profile?.company_logo_url || '';
        this.loading = false;
        if (!this.profile) this.errorMsg = 'Your profile came back empty.';
        this.cdr.markForCheck();
      },
      error: (err: any) => {
        this.loading = false;
        this.errorMsg = err?.error?.message || 'Check the connection, then try again.';
        this.cdr.markForCheck();
      }
    });
  }

  /* ── what the page says about the account ── */

  get kind(): AccountKind { return accountKind(this.auth.getRoles(), this.profile?.user_type); }
  get role(): string { return roleLabel(this.auth.getRoles(), this.profile?.user_type); }
  get roleIcon(): string { return roleIcon(this.kind); }
  get initials(): string { return initialsOf(this.profile?.username || this.profile?.email); }
  get plant(): string | null { return plantLabel(this.profile); }
  get managedBy(): string { return managedNote(this.kind); }
  get lastSignIn(): string { return whenLabel(this.profile?.last_login_at, this.locale) || 'Not recorded'; }
  get createdOn(): string | null { return dayLabel(this.profile?.created_at, this.locale); }
  get mobile(): string { return typeof this.profile?.mobile === 'string' ? this.profile.mobile.trim() : ''; }

  /** A company admin sets the company's picture; everyone of the company sees it in the header. */
  get canSetPicture(): boolean { return !this.auth.isSntSuper() && !!this.auth.getCompanyId() && this.auth.isCompanyAdmin(); }

  /* ── the company picture ── */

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

  /** Everyone in the company sees the picture, so taking it away is asked first. */
  async removePicture(): Promise<void> {
    if (this.savingPicture) return;
    const company = this.profile?.company_name || 'your company';
    const yes = await this.confirm.ask({
      title: 'Remove the company picture?',
      message: `Everyone in ${company} will see the first letter of their name in the top bar instead. You can add a picture again at any time.`,
      confirmText: 'Remove picture',
      icon: 'hide_image'
    });
    if (!yes || this.gone || this.savingPicture) return;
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

  /* ── change password ── */

  openPassword(): void {
    this.resetPassword();
    this.showPassword = true;
  }

  closePassword(): void {
    if (this.changingPw) return;            // the answer is on its way; it closes the dialog itself
    this.showPassword = false;
    this.resetPassword();
  }

  private resetPassword(): void {
    this.pwForm = EMPTY_DRAFT();
    this.pwErr = '';
    this.pwCurrentWrong = '';
    this.pwSubmitted = false;
    this.pwVisible = { current: false, new: false, confirm: false };
    this.capsLock = false;
  }

  get pwChecks() { return passwordChecks(this.pwForm); }

  /** The field's problem to show now, or ''. */
  pwProblem(field: PasswordField): string {
    if (field === 'current' && this.pwCurrentWrong) return this.pwCurrentWrong;
    return this.pwSubmitted ? passwordProblems(this.pwForm)[field] || '' : '';
  }

  /** Editing the current password answers the server's "incorrect". */
  currentEdited(): void { this.pwCurrentWrong = ''; }

  toggleVisible(field: PasswordField): void {
    this.pwVisible = { ...this.pwVisible, [field]: !this.pwVisible[field] };
  }

  /** Caps Lock turns a correct password into a wrong one; say so while it is on. */
  watchCaps(event: Event): void {
    const key = event as KeyboardEvent;
    if (typeof key.getModifierState === 'function') this.capsLock = key.getModifierState('CapsLock');
  }

  changePassword(): void {
    if (this.changingPw) return;
    this.pwErr = '';
    this.pwSubmitted = true;
    const problems = passwordProblems(this.pwForm);
    const first = (['current', 'new', 'confirm'] as PasswordField[]).find(f => problems[f] || (f === 'current' && this.pwCurrentWrong));
    if (first) { this.focusField(first); return; }

    this.changingPw = true;
    this.cdr.markForCheck();
    this.auth.changeMyPassword(this.pwForm.current_password, this.pwForm.new_password).subscribe({
      next: () => {
        this.changingPw = false;
        this.closePassword();
        this.toast.success('Password changed. Use the new one the next time you sign in.');
        this.cdr.markForCheck();
      },
      error: (err: any) => {
        this.changingPw = false;
        const message = err?.error?.message || '';
        // 400 since 7 Dec 2026; an API not yet updated answers 401
        if ((err?.status === 400 || err?.status === 401) && /current password/i.test(message)) {
          this.pwCurrentWrong = 'Your current password is not correct. Check it and try again.';
          this.focusField('current');
        } else {
          this.pwErr = message || 'Your password could not be changed. Try again.';
        }
        this.cdr.markForCheck();
      }
    });
  }

  private focusField(field: PasswordField): void {
    const id = field === 'current' ? 'pwCurrent' : field === 'new' ? 'pwNew' : 'pwConfirm';
    this.cdr.markForCheck();
    setTimeout(() => this.pwFormEl?.nativeElement.querySelector<HTMLInputElement>(`#${id}`)?.focus());
  }
}
