import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { LoginService } from '../services/login.service';

import { NoAuthGuard } from './no-auth-guard.guard';

describe('NoAuthGuard', () => {
  let guard: NoAuthGuard;
  let loggedIn: jasmine.Spy;
  let navigate: jasmine.Spy;

  beforeEach(() => {
    loggedIn = jasmine.createSpy('isLoggedIn');
    navigate = jasmine.createSpy('navigate');
    TestBed.configureTestingModule({
      providers: [
        { provide: LoginService, useValue: { isLoggedIn: loggedIn } },
        { provide: Router, useValue: { navigate } }
      ]
    });
    guard = TestBed.inject(NoAuthGuard);
  });

  it('allows the expected session state', () => {
    loggedIn.and.returnValue(false);
    expect(guard.canActivate()).toBeTrue();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('redirects sessions that cannot activate this route', () => {
    loggedIn.and.returnValue(true);
    expect(guard.canActivate()).toBeFalse();
    expect(navigate).toHaveBeenCalledOnceWith(['/browser']);
  });
});
