import { NgModule } from '@angular/core';
import { Routes, RouterModule } from '@angular/router';

import { WelcomeComponent } from './components/welcome/welcome.component';
import { RegisterComponent } from './components/register/register.component';
import { BrowserComponent } from './components/browser/browser.component';
import { LoginComponent } from './components/login/login.component';

import { NoAuthGuard } from './guards/no-auth-guard.guard';
import { AuthGuard } from './guards/auth-guard.guard';
import { GenerosComponent } from './components/myanime/pages/generos/generos.component';
import { PopularesComponent } from './components/myanime/pages/populares/populares.component';
import { TemporadaComponent } from './components/myanime/pages/temporada/temporada.component';
import { VideoComponent } from './components/video/video.component';
import { RecoveryComponent } from './components/recovery/recovery.component';
import { SearchComponent } from './components/search/search.component';
import { MusicComponent } from './components/music/music.component';
import { AdminComponent } from './components/admin/admin.component';
import { AdminGuard } from './guards/admin.guard';

const routes: Routes = [
  {
    path: '',
    component: WelcomeComponent,
    canActivate: [NoAuthGuard]
  },
  {
    path: 'login',
    component: LoginComponent,
    canActivate: [NoAuthGuard]
  },
  {
    path: 'browser',
    component: BrowserComponent,
    canActivate: [AuthGuard]
  },
  {
    path: 'register',
    component: RegisterComponent,
    canActivate: [NoAuthGuard]
  },
  {
    path: 'recuperar',
    component: RecoveryComponent
  },
  {
    path: 'restablecer',
    component: RecoveryComponent
  },
  {
    path: 'anime/seguimiento',
    loadComponent: () => import('./components/myanime/pages/seguimiento/seguimiento.component').then(module => module.SeguimientoComponent),
    canActivate: [AuthGuard]
  },
  {
    path: 'generos',
    component: GenerosComponent,
    canActivate: [AuthGuard]
  },
  {
    path: 'populares',
    component: PopularesComponent,
    canActivate: [AuthGuard]
  },
  {
    path: 'anime/explorar',
    loadComponent: () => import('./components/myanime/pages/explorar/explorar.component').then(page => page.ExplorarComponent),
    canActivate: [AuthGuard]
  },
  {
    path: 'temporada',
    component: TemporadaComponent,
    canActivate: [AuthGuard]
  },
  {
    path: 'videos/:category/:subcategory/:video',
    component: VideoComponent,
    canActivate: [AuthGuard]
  },
  {
    path: 'buscar',
    component: SearchComponent,
    canActivate: [AuthGuard]
  },
  {
    path: 'musica',
    component: MusicComponent,
    canActivate: [AuthGuard]
  },
  {
    path: 'iptv',
    loadComponent: () => import('./components/iptv/iptv.component').then(module => module.IptvComponent),
    canActivate: [AuthGuard]
  },
  {
    path: 'cine-y-series',
    redirectTo: 'cine-y-series/descubrir',
    pathMatch: 'full'
  },
  {
    path: 'cine-y-series/estadisticas',
    loadComponent: () => import('./components/trakt/trakt-statistics.component').then(m => m.TraktStatisticsComponent),
    canActivate: [AuthGuard]
  },
  {
    path: 'cine-y-series/calendario',
    loadComponent: () => import('./components/trakt/trakt-calendar.component').then(m => m.TraktCalendarComponent),
    canActivate: [AuthGuard]
  },
  {
    path: 'cine-y-series/descubrir',
    loadComponent: () => import('./components/trakt/trakt-discovery.component').then(m => m.TraktDiscoveryComponent),
    canActivate: [AuthGuard]
  },
  {
    path: 'cine-y-series/seguimiento',
    loadComponent: () => import('./components/trakt/trakt-tracking.component').then(m => m.TraktTrackingComponent),
    canActivate: [AuthGuard]
  },
  {
    path: 'trakt',
    loadComponent: () => import('./components/trakt/trakt.component').then(m => m.TraktComponent),
    canActivate: [AuthGuard]
  },
  {
    path: 'admin',
    component: AdminComponent,
    canActivate: [AdminGuard]
  },
  {
    path: '**',
    redirectTo: ''
  }
];

@NgModule({
  imports: [RouterModule.forRoot(routes)],
  exports: [RouterModule]
})
export class AppRoutingModule { }
