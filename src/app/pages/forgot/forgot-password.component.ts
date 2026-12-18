import { PageGuideComponent } from '../../layout/header/page-guide.component';
import { Component, OnInit, OnDestroy, ChangeDetectorRef } from "@angular/core";
import { CommonModule } from "@angular/common";
import { ReactiveFormsModule, FormGroup, FormControl, Validators } from "@angular/forms";
import { RouterModule } from "@angular/router";
import { AuthService } from "../../core/services/auth.service";

/* Forgot password says what happened (17 Dec 2026): the email sent and to which
   address, no account with that email (under the field), an account or company
   turned off, or the email not sent. It used to answer "If the account exists,
   a reset link has been sent" to every address, so nobody could tell whether to
   wait for an email or fix the address. */
export interface ForgotReply { email?: string; delivery?: "sent" | "slow"; message?: string; }

/** The sentence shown once the link is sent. */
export function forgotSentText(reply: ForgotReply | null | undefined, typed: string): string {
    const to = reply?.email || typed;
    if (reply?.delivery === "slow") return `A reset link is on its way to ${to}, but the mail server is slow. If it has not arrived in 10 minutes, try again.`;
    if (reply?.delivery === "sent") return `We sent a password reset link to ${to}. It works for 15 minutes. If it is not in your inbox, check the spam folder.`;
    // an API from before 17 Dec 2026 says only "if the account exists"
    return reply?.message || `If ${to} has an account, a reset link is on its way.`;
}



@Component({

    selector: 'app-forgot-password',
    standalone: true,

    imports: [
        PageGuideComponent,
        CommonModule,
        ReactiveFormsModule,
        RouterModule
    ],

    templateUrl: './forgot-password.component.html',
    styleUrls: ['./forgot-password.component.scss']

})

export class ForgotPasswordComponent


    implements OnInit, OnDestroy {

    loading = false;
    /** the link went out: to which address, and what to tell the person */
    sent: { email: string; text: string; slow: boolean } | null = null;
    /** no account with that email: said under the field */
    fieldError = '';
    /** turned off, not sent, too many, no connection: said above the button */
    error = '';
    isDark = false;


    ////////////////////////////////////////////
    // FORM
    ////////////////////////////////////////////

    form = new FormGroup({
        email: new FormControl('',
            [Validators.required, Validators.email])
    });


    ////////////////////////////////////////////
    // CAROUSEL
    ////////////////////////////////////////////

    currentSlide = 0;
    intervalId: any;

    slides = [
        {
            image: '/images/product/machine_login_02.png',
            title: 'Reset Password Securely',
            desc: 'Recover access to your dashboard'
        },

        {
            image: '/images/product/machine_login_02.png',
            title: 'Secure Authentication',
            desc: 'Your data stays protected'
        },

        {
            image: '/images/product/machine_login_02.png',
            title: 'Back to Production Fast',
            desc: 'Minimize downtime quickly'
        }

    ];



    constructor(
        private auth: AuthService,
            private cdr: ChangeDetectorRef

    ) { }


    ////////////////////////////////////////////
    // INIT
    ////////////////////////////////////////////

    ngOnInit(): void {

        this.startCarousel();
        // a changed address answers "No account uses this email"
        this.form.controls.email.valueChanges.subscribe(() => {
            if (this.fieldError) { this.fieldError = ''; this.cdr.markForCheck(); }
        });
        this.isDark =
            document.documentElement.classList.contains('dark');
    }



    ////////////////////////////////////////////
    // DESTROY
    ////////////////////////////////////////////

    ngOnDestroy(): void {
        this.pauseCarousel();
    }


    ////////////////////////////////////////////
    // DARK MODE
    ////////////////////////////////////////////

    toggleDark() {
        this.isDark = !this.isDark;
        if (this.isDark) {
            document.documentElement.classList.add('dark');
            localStorage.setItem('theme', 'dark');
        }
        else {

            document.documentElement.classList.remove('dark');
            localStorage.setItem('theme', 'light');
        }

    }


    ////////////////////////////////////////////
    // CAROUSEL
    ////////////////////////////////////////////

    startCarousel() {

        this.pauseCarousel();
        this.intervalId = setInterval(() => {
            this.nextSlide();
        }, 4000);

    }

    pauseCarousel() {
        if (this.intervalId)
            clearInterval(this.intervalId);
    }


    nextSlide() {
        this.currentSlide =
            (this.currentSlide + 1)
            % this.slides.length;
    }

    goToSlide(index: number) {
        this.currentSlide = index;
    }


    ////////////////////////////////////////////
    // SUBMIT
    ////////////////////////////////////////////

submit() {
  if (this.loading) return;
  this.form.controls.email.setValue(this.form.controls.email.value?.trim() || '');
  this.form.markAllAsTouched();
  if (this.form.invalid) return;
  this.send(this.form.value.email!);
}

/** Sends the link again to the same address (it may be in spam, or the mail server slow). */
sendAgain() {
  if (this.loading || !this.sent) return;
  this.send(this.form.value.email || this.sent.email);
}

/** Back to the form, to try another address. */
useDifferentEmail() {
  this.sent = null;
  this.error = '';
  this.cdr.detectChanges();
  setTimeout(() => document.getElementById('reset-email')?.focus());
}

private send(email: string) {
  this.loading = true;
  this.error = '';
  this.fieldError = '';

  this.auth.forgotPassword(email)
    .subscribe({
      next: (res: any) => {
        this.sent = { email: res?.email || email, text: forgotSentText(res, email), slow: res?.delivery === 'slow' };
        this.loading = false;
        this.cdr.detectChanges();
      },
      error: (err) => {
        const body = err?.error;
        if (!err?.status) this.error = 'Cannot reach the server. Check your internet connection and try again.';
        else if (body?.code === 'NO_ACCOUNT') this.fieldError = body.message;
        else this.error = body?.message || 'The reset link could not be sent. Try again in a few minutes.';
        // a refused "send again" goes back to the form, with the reason
        this.sent = null;
        this.loading = false;
        this.cdr.detectChanges();
        if (this.fieldError) setTimeout(() => document.getElementById('reset-email')?.focus());
      }
    });
}

}
