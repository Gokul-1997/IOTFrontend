import { Component, Input, Output, EventEmitter, OnInit, ChangeDetectorRef, DestroyRef, inject } from '@angular/core';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators, AbstractControl, ValidationErrors } from '@angular/forms';
import { CommonModule } from '@angular/common';
import { forkJoin } from 'rxjs';

import { OperatorService } from './operator.service';
import { DialogFormBase } from '../../shared/dialog-form.base';
import { ToastService } from '../../core/services/toast.service';
import { MatIconModule } from '@angular/material/icon';
import { NO_PERSON, StoredImageDirective } from '../../shared/stored-image.directive';
import { PictureService } from '../../core/services/picture.service';
import { PhotoCropService, croppedNote } from '../../shared/photo-crop/photo-crop.service';
import { photoInputProblem } from '../../shared/photo-crop/photo-crop.specs';
import { initialsOf } from '../../shared/initials';

function optionalBirthDate(control: AbstractControl): ValidationErrors | null {
  if (!control.value) return null;
  const value = String(control.value);
  const date = new Date(value + 'T00:00:00Z');
  const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !value.startsWith('0000-') && Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === value && value <= today ? null : { birthDate: true };
}

@Component({
  standalone: true,
  selector: 'app-operator-form',
  templateUrl: './operator-form.component.html',
  imports: [CommonModule, ReactiveFormsModule, MatIconModule, StoredImageDirective],
  styles: [`
    .op-photo { display: flex; align-items: center; gap: 1rem; }
    .op-photo-frame { position: relative; flex: none; width: 4.5rem; height: 4.5rem; border-radius: 50%; overflow: hidden;
      display: grid; place-items: center; background: var(--mexa-row-alt, #e2e8f0); border: 1px solid var(--mexa-rule, #cbd5e1); }
    .op-photo-frame img { width: 100%; height: 100%; object-fit: cover; }
    .op-photo-initials { font-weight: 700; font-size: 1.25rem; color: var(--mexa-ink-3, #475569); }
    .op-photo-busy { position: absolute; inset: 0; display: grid; place-items: center; background: rgb(15 23 42 / .45); }
    .op-photo-actions { display: grid; gap: .35rem; min-width: 0; }
    .op-photo-pick { position: relative; cursor: pointer; }
    .op-photo-pick input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
    .op-photo-pick:focus-within { outline: 2px solid var(--mexa-blue, #2563eb); outline-offset: 2px; }
    .op-photo-pick.is-disabled { opacity: .6; pointer-events: none; }
  `]
})
export class OperatorFormComponent extends DialogFormBase implements OnInit {

  @Input() data: any;
  @Output() saved = new EventEmitter<void>();
  @Output() close = new EventEmitter<void>();

  form!: FormGroup;
  shifts: any[] = [];
  machines: any[] = [];
  saving = false;
  /* The operator's photo (3 Dec 2026, the user: "operator photo needs to be in
     the software"): uploaded at once, saved on the operator with Save. */
  uploading = false;
  photoError = '';
  /** what was uploaded, after it was framed and made small: "800 × 800 px · 61 KB (your file: 4.2 MB)" */
  photoNote = '';
  readonly noPerson = NO_PERSON;
  private readonly crop = inject(PhotoCropService);
  private gone = false;
  readonly today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

  constructor(
    private fb: FormBuilder,
    private service: OperatorService,
    private toast: ToastService,
    private cdr: ChangeDetectorRef,
    private pictures: PictureService
  ) {
    super();
    inject(DestroyRef).onDestroy(() => { this.gone = true; });
  }

  dismiss() { this.close.emit(); }

  ngOnInit() {
    this.form = this.fb.group({
      operator_code: ['', Validators.required],
      operator_name: ['', Validators.required],
      skill_level:   [''],
      phone_number: ['', [Validators.maxLength(30), Validators.pattern(/^\+?[0-9][0-9 ()-]{5,29}$/)]],
      date_of_birth: ['', optionalBirthDate],
      shift_id:      [null, Validators.required],
      machine_ids:   [[]],
      photo_url:     [''],
      is_active:     [true]
    });

    this.loadMasters();
  }

  loadMasters() {
    forkJoin({
      shifts:   this.service.getShifts(),
      machines: this.service.getMachines()
    }).subscribe((res: any) => {
      this.shifts   = res.shifts.data   || [];
      this.machines = res.machines.data || [];

      if (this.data) {
        this.form.patchValue({
          operator_code: this.data.operator_code,
          operator_name: this.data.operator_name,
          skill_level:   this.data.skill_level,
          phone_number: this.data.phone_number || '',
          date_of_birth: this.data.date_of_birth?.slice(0, 10) || '',
          shift_id:      Number(this.data.shift_id),
          machine_ids:   (this.data.machine_ids || []).map(Number),
          photo_url:     this.data.photo_url || '',
          is_active:     this.data.is_active
        });
      }

      this.cdr.detectChanges();
    });
  }

  get photo(): string { return this.form?.get('photo_url')?.value || ''; }

  /** The name's initials, in the photo's place until there is one. */
  get initials(): string { return initialsOf(this.form?.get('operator_name')?.value); }

  /**
   * A photo is chosen, then framed in the circle and made small (PhotoCropService,
   * 3 Dec 2026: "crop like WhatsApp; compress a high-resolution photo"), then
   * uploaded at once; it is saved on the operator with Save. Cancel in the
   * framing leaves the photo as it was.
   */
  async onPhotoSelect(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';                                   // the same file can be chosen again
    if (!file || this.uploading || this.saving) return;
    this.photoError = photoInputProblem(file);
    if (this.photoError) { this.cdr.markForCheck(); return; }
    const photo = await this.crop.open(file, 'operator');
    if (!photo || this.gone) return;
    this.uploading = true;
    this.photoNote = '';
    this.cdr.markForCheck();
    this.pictures.upload('operators', photo.file).subscribe({
      next: res => {
        this.uploading = false;
        this.form.patchValue({ photo_url: res.fileUrl });
        this.form.get('photo_url')?.markAsDirty();
        this.photoNote = croppedNote(photo);
        this.cdr.markForCheck();
      },
      error: (err: any) => {
        this.uploading = false;
        this.photoError = err?.error?.message || 'The photo could not be uploaded. Try again.';
        this.cdr.markForCheck();
      }
    });
  }

  removePhoto(): void {
    if (this.uploading || this.saving) return;
    this.photoError = '';
    this.photoNote = '';
    this.form.patchValue({ photo_url: '' });
    this.form.get('photo_url')?.markAsDirty();
  }

  isMachineSelected(id: number): boolean {
    return (this.form.get('machine_ids')?.value || []).includes(+id);
  }

  toggleMachine(id: number) {
    const current: number[] = [...(this.form.get('machine_ids')?.value || [])];
    const idx = current.indexOf(+id);
    if (idx === -1) current.push(+id);
    else current.splice(idx, 1);
    this.form.get('machine_ids')?.setValue(current);
  }

  submit() {
    this.form.markAllAsTouched();
    if (this.form.invalid || this.saving || this.uploading) return;

    this.saving = true;

    if (this.data) {
      const changed: any = {};
      Object.keys(this.form.controls).forEach(key => {
        let newVal = this.form.get(key)?.value;
        let oldVal = this.data[key];
        if (key === 'photo_url') { newVal = newVal || null; oldVal = oldVal || null; }      // no photo is null either way
        if (JSON.stringify(newVal) !== JSON.stringify(oldVal)) changed[key] = newVal;
      });

      if (Object.keys(changed).length === 0) {
        this.saving = false;
        this.close.emit();
        return;
      }

      this.service.update(this.data.id, changed).subscribe({
        next: () => { this.saving = false; this.saved.emit(); },
        error: (err: any) => {
          this.saving = false;
          this.toast.error(err?.error?.message || 'Update failed. Try again.');
        }
      });
    } else {
      this.service.create({ ...this.form.value, photo_url: this.form.value.photo_url || null }).subscribe({
        next: () => { this.saving = false; this.saved.emit(); },
        error: (err: any) => {
          this.saving = false;
          this.toast.error(err?.error?.message || 'Create failed. Try again.');
        }
      });
    }
  }
}
