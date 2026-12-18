import { ChangeDetectionStrategy, Component } from '@angular/core';
import { timeout } from 'rxjs';
import { Router } from '@angular/router';
import { LoginService } from 'src/app/services/login.service';

@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
  selector: 'app-login',
  templateUrl: './login.component.html',
  styleUrls: ['../auth.css']
})
export class LoginComponent {
  username: string = '';
  password: string = '';
  readonly isTv = /\bNehliTV\//.test(navigator.userAgent);
  remember = false;
  isLoading = false;
  loginError = false;
  errorMessage = '';

  constructor(private loginService: LoginService, private router: Router) { }

  onSubmit() {
    // Evitar envío si ya está cargando o campos vacíos
    if (this.isLoading || !this.username.trim() || !this.password.trim()) {
      return;
    }

    this.isLoading = true;
    this.loginError = false;

    this.loginService.login(this.username, this.password, this.isTv || this.remember).pipe(timeout(15_000)).subscribe({
      next: (response) => {
        if (response.data) {
          this.router.navigate(['/browser']);
        } else {
          this.loginError = true;
          this.errorMessage = 'El usuario o la contraseña son incorrectos.';
        }
        this.isLoading = false;
      },
      error: response => {
        this.loginError = true;
        this.errorMessage = response.error?.error || 'Error en la solicitud al servidor. Inténtalo de nuevo.';
        this.isLoading = false;
      }
    });
  }
}
