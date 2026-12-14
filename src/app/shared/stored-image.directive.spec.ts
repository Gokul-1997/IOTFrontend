import { Component, signal } from '@angular/core';
import { TestBed, ComponentFixture } from '@angular/core/testing';
import { BehaviorSubject } from 'rxjs';
import { NO_PERSON, NO_PHOTO, PHOTO_LOADING, PHOTO_UNAVAILABLE, StoredImageDirective } from './stored-image.directive';
import { StoredImageService } from '../core/services/stored-image.service';

@Component({ standalone: true, imports: [StoredImageDirective], template: '<img [appStoredImage]="image()" />' })
class Host { image = signal('/api/files/companies/4/images/machines/80e8bcb4-c6f7-4f2e-a3aa-3d0a4f4a4cc1.png'); }
let fixture: ComponentFixture<Host>, service: any;
let release: ReturnType<typeof vi.fn>;
let imageVisible = false;
beforeEach(() => {
  vi.useFakeTimers(); release = vi.fn(); imageVisible = false;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({
    x: 0, y: imageVisible ? 10 : 10000, left: 0, right: 100,
    top: imageVisible ? 10 : 10000, bottom: imageVisible ? 100 : 10100, width: 100, height: 90, toJSON: () => ({})
  }));
  service = {
    protectedUrl: (value: string) => value.startsWith('/api/files/') ? 'https://own-api.example' + value : null,
    acquire: vi.fn().mockReturnValue({ source$: new BehaviorSubject('blob:private-image'), release })
  };
  TestBed.configureTestingModule({ imports: [Host], providers: [{ provide: StoredImageService, useValue: service }] });
  fixture = TestBed.createComponent(Host); fixture.detectChanges();
});
afterEach(() => { fixture.destroy(); vi.restoreAllMocks(); vi.useRealTimers(); });
const visible = (value: boolean) => { imageVisible = value; document.dispatchEvent(new Event('scroll')); vi.advanceTimersByTime(20); };

test('offscreen files defer download and release their consumer when they leave the viewport', () => {
  expect(service.acquire).not.toHaveBeenCalled();
  visible(true);
  expect(service.acquire).toHaveBeenCalledOnce();
  expect(fixture.nativeElement.querySelector('img').getAttribute('src')).toBe('blob:private-image');
  visible(false); expect(release).toHaveBeenCalledOnce();
  visible(true); expect(service.acquire).toHaveBeenCalledTimes(2);
});

test('legacy HTTPS images use direct src and visibility changes do not assign it twice', () => {
  fixture.componentInstance.image.set('https://old-bucket.example/image.png'); fixture.detectChanges();
  const image = fixture.nativeElement.querySelector('img') as HTMLImageElement;
  const assigned = vi.spyOn(image, 'setAttribute');
  visible(true);
  expect(image.getAttribute('src')).toBe('https://old-bucket.example/image.png');
  expect(service.acquire).not.toHaveBeenCalled();
  expect(assigned).not.toHaveBeenCalled();
});

test('a foreign local-file-looking URL and unsafe URL use the fallback', () => {
  fixture.componentInstance.image.set('https://foreign.example/api/files/companies/4/images/machines/file.png'); fixture.detectChanges();
  expect(fixture.nativeElement.querySelector('img').getAttribute('src')).toBe(PHOTO_UNAVAILABLE);
  fixture.componentInstance.image.set('javascript:alert(1)'); fixture.detectChanges();
  expect(fixture.nativeElement.querySelector('img').getAttribute('src')).toBe(PHOTO_UNAVAILABLE);
  expect(service.acquire).not.toHaveBeenCalled();
});

/* 8 Dec 2026, the user: on reload the Live Dashboard showed the stock machine picture on every card */
test('a photo not yet on screen, or on its way, is a faint empty frame — never a picture of a machine', () => {
  const img = () => fixture.nativeElement.querySelector('img') as HTMLImageElement;
  expect(img().getAttribute('src')).toBe(PHOTO_LOADING);                // off screen
  expect(img().classList).toContain('is-photo-loading');
  const source = new BehaviorSubject<string | null>(null);
  service.acquire.mockReturnValue({ source$: source, release });
  visible(true);
  expect(img().getAttribute('src')).toBe(PHOTO_LOADING);                // on its way
  source.next('blob:the-photo');
  expect(img().getAttribute('src')).toBe('blob:the-photo');
  expect(img().classList).not.toContain('is-photo-loading');
  for (const mark of [PHOTO_LOADING, PHOTO_UNAVAILABLE, NO_PHOTO]) expect(decodeURIComponent(mark)).not.toMatch(/\.png|machine_login/);
});

test('a photo that cannot be loaded says so', () => {
  const source = new BehaviorSubject<string | null>(null);
  service.acquire.mockReturnValue({ source$: source, release });
  visible(true);
  source.next(null);                                                    // the download failed
  const img = fixture.nativeElement.querySelector('img') as HTMLImageElement;
  expect(img.getAttribute('src')).toBe(PHOTO_UNAVAILABLE);
  expect(decodeURIComponent(PHOTO_UNAVAILABLE)).toContain('Photo unavailable');
});

@Component({ standalone: true, imports: [StoredImageDirective], template: '<img [appStoredImage]="image" [imageFallback]="fallback" />' })
class PersonHost { image = '/api/files/companies/4/images/operators/80e8bcb4-c6f7-4f2e-a3aa-3d0a4f4a4cc1.png'; fallback = NO_PERSON; }

test('a person\'s picture on its way is their silhouette', () => {
  const person = TestBed.createComponent(PersonHost); person.detectChanges();
  expect(person.nativeElement.querySelector('img').getAttribute('src')).toBe(NO_PERSON);
  person.destroy();
});

/* 28 Oct 2026, the user: only a machine with no photo added says "No photo" */
test('no photo added: the "No photo" mark; a photo that will not load says it is unavailable', () => {
  const img = () => fixture.nativeElement.querySelector('img') as HTMLImageElement;
  for (const none of ['', null, undefined]) {
    fixture.componentInstance.image.set(none as any); fixture.detectChanges();
    expect(img().getAttribute('src')).toBe(NO_PHOTO);
    expect(img().classList).toContain('is-no-photo');
  }
  expect(decodeURIComponent(NO_PHOTO)).toContain('No photo');
  fixture.componentInstance.image.set('https://old-bucket.example/image.png'); fixture.detectChanges();
  expect(img().classList).not.toContain('is-no-photo');
  img().dispatchEvent(new Event('error'));
  expect(img().getAttribute('src')).toBe(PHOTO_UNAVAILABLE);
  expect(img().classList).not.toContain('is-no-photo');
});
