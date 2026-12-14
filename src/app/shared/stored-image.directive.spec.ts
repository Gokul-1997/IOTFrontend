import { Component, signal } from '@angular/core';
import { TestBed, ComponentFixture } from '@angular/core/testing';
import { BehaviorSubject } from 'rxjs';
import { StoredImageDirective } from './stored-image.directive';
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
  expect(fixture.nativeElement.querySelector('img').getAttribute('src')).toBe('/images/product/machine_login_02.png');
  fixture.componentInstance.image.set('javascript:alert(1)'); fixture.detectChanges();
  expect(fixture.nativeElement.querySelector('img').getAttribute('src')).toBe('/images/product/machine_login_02.png');
  expect(service.acquire).not.toHaveBeenCalled();
});
