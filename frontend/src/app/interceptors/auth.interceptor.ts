import { Injectable } from '@angular/core';
import {
    HttpRequest,
    HttpHandler,
    HttpEvent,
    HttpInterceptor
} from '@angular/common/http';
import { Observable } from 'rxjs';
import { LoginService } from '../services/login.service';
import { environments } from 'src/environments/environments';

@Injectable()
export class AuthInterceptor implements HttpInterceptor {

    constructor(private loginService: LoginService) { }

    intercept(request: HttpRequest<unknown>, next: HttpHandler): Observable<HttpEvent<unknown>> {
        const token = this.loginService.getToken();

        const api = new URL(environments.baseURL, window.location.origin);
        const target = new URL(request.url, window.location.href);
        const isApi = target.origin === api.origin && target.pathname.startsWith(api.pathname.replace(/\/$/, '') + '/api/');

        if (token && token !== 'undefined' && isApi && !request.headers.has('Authorization')) {
            const cloned = request.clone({
                headers: request.headers.set('Authorization', `Bearer ${token}`)
            });
            return next.handle(cloned);
        }

        return next.handle(request);
    }
}
