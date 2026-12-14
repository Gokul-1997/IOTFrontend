import { Component } from '@angular/core';
import { TestBed, ComponentFixture } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { PhotoViewerComponent } from './photo-viewer.component';
import { PhotoViewerService } from './photo-viewer.service';
import { NO_PERSON, NO_PHOTO } from '../stored-image.directive';
import { StoredImageService } from '../../core/services/stored-image.service';

/*
 * A machine's or operator's photo in full (3 Dec 2026, the user: "click the
 * image to show it in full" on the machine's page and in the Machines and
 * Operators lists): one viewer for every page, in the same dialog card.
 */
@Component({ standalone: true, template: '' })
class Blank {}

const OPERATOR_PHOTO = '/api/files/companies/4/images/operators/6b1f8f2e-2b1c-4c1e-9a7a-3f0b9d2c1e44.png';
const MACHINE_PHOTO = '/api/files/companies/4/images/machines/80e8bcb4-c6f7-4f2e-a3aa-3d0a4f4a4cc1.png';

let fixture: ComponentFixture<PhotoViewerComponent>;
let photos: PhotoViewerService;
/* The image loader checks whether it is on screen in an animation frame (stored-image.directive). */
let frames: FrameRequestCallback[] = [];
const el = () => fixture.nativeElement as HTMLElement;
const dialog = () => el().querySelector('.ui-overlay .ui-dialog') as HTMLElement | null;
const image = () => el().querySelector('.pv-image') as HTMLImageElement;
const show = () => { frames.splice(0).forEach(frame => frame(0)); fixture.detectChanges(); };

beforeEach(async () => {
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => { frames.push(frame); return frames.length; });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  TestBed.configureTestingModule({
    imports: [PhotoViewerComponent],
    providers: [
      provideRouter([{ path: 'operators', component: Blank }, { path: 'machines', component: Blank }]),
      { provide: StoredImageService, useValue: {
        protectedUrl: (value: string) => value.startsWith('/api/files/') ? 'https://own-api.example' + value : null,
        acquire: () => ({ source$: new BehaviorSubject('blob:the-photo'), release: () => {} })
      } }
    ]
  });
  await TestBed.inject(Router).navigateByUrl('/operators');
  fixture = TestBed.createComponent(PhotoViewerComponent);
  photos = TestBed.inject(PhotoViewerService);
  fixture.detectChanges();
});
afterEach(() => { fixture.destroy(); vi.unstubAllGlobals(); });

test('nothing is drawn until a photo is opened, and no photo opens nothing', () => {
  expect(dialog()).toBeNull();
  photos.open({ kind: 'machine', src: null, title: 'VMC-1' });
  photos.open({ kind: 'person', src: '   ', title: 'Saran' });
  fixture.detectChanges();
  expect(photos.current()).toBeNull();
  expect(dialog()).toBeNull();
});

test('an operator’s photo: a dialog named for them, their ID, and the photo itself', () => {
  photos.open({ kind: 'person', src: OPERATOR_PHOTO, title: 'Saran', subtitle: 'ID 2106' });
  fixture.detectChanges();
  const d = dialog()!;
  expect(d.getAttribute('role')).toBe('dialog');
  expect(d.getAttribute('aria-modal')).toBe('true');
  expect(el().querySelector('#' + d.getAttribute('aria-labelledby'))?.textContent?.trim()).toBe('Saran');
  expect(d.querySelector('.ui-dialog-subtitle')?.textContent?.trim()).toBe('ID 2106');
  expect(d.classList).toContain('ui-dialog-sm');                      // a portrait: the narrow card
  expect(image().alt).toBe('Photo of Saran');
  expect(image().getAttribute('src')).toBe(NO_PERSON);                 // until it is on screen: a silhouette, never a machine
  show();
  expect(image().getAttribute('src')).toBe('blob:the-photo');
});

test('a machine’s photo: the wide card, no second line without a model, and "No photo" if it cannot load', () => {
  photos.open({ kind: 'machine', src: MACHINE_PHOTO, title: 'VMC - 9 - M' });
  fixture.detectChanges();
  expect(dialog()!.classList).toContain('ui-dialog-lg');
  expect(dialog()!.querySelector('.ui-dialog-subtitle')).toBeNull();
  expect(image().alt).toBe('Photo of VMC - 9 - M');
  show();
  image().dispatchEvent(new Event('error'));
  expect(image().getAttribute('src')).toBe(NO_PHOTO);
});

test('a missing name still gives the dialog a title', () => {
  photos.open({ kind: 'person', src: OPERATOR_PHOTO, title: '--' });
  expect(photos.current()?.title).toBe('Operator');
  photos.open({ kind: 'machine', src: MACHINE_PHOTO, title: undefined, subtitle: '  ' });
  expect(photos.current()?.title).toBe('Machine');
  expect(photos.current()?.subtitle).toBeNull();
});

test('× and a click outside the card close it; a click on the photo does not', () => {
  photos.open({ kind: 'person', src: OPERATOR_PHOTO, title: 'Saran' });
  fixture.detectChanges();
  image().click();
  fixture.detectChanges();
  expect(dialog()).not.toBeNull();
  (el().querySelector('button[aria-label="Close the photo"]') as HTMLButtonElement).click();
  fixture.detectChanges();
  expect(dialog()).toBeNull();

  photos.open({ kind: 'person', src: OPERATOR_PHOTO, title: 'Saran' });
  fixture.detectChanges();
  (el().querySelector('.ui-overlay') as HTMLElement).click();
  fixture.detectChanges();
  expect(dialog()).toBeNull();
});

test('another page closes it; the same page with other filters in the address does not', async () => {
  const router = TestBed.inject(Router);
  photos.open({ kind: 'person', src: OPERATOR_PHOTO, title: 'Saran' });
  await router.navigateByUrl('/operators?sort=name&dir=asc');
  expect(photos.current()).not.toBeNull();
  await router.navigateByUrl('/machines');
  expect(photos.current()).toBeNull();
});

test('signed out (the layout goes): the photo is not left waiting for the next sign-in', () => {
  photos.open({ kind: 'machine', src: MACHINE_PHOTO, title: 'VMC-1' });
  fixture.destroy();
  expect(photos.current()).toBeNull();
});
