import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { PopularesComponent } from './pages/populares/populares.component';
import { TemporadaComponent } from './pages/temporada/temporada.component';
import { GenerosComponent } from './pages/generos/generos.component';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';

import { AnimeDiscoveryComponent } from './components/anime-discovery/anime-discovery.component';


@NgModule({
  declarations: [
    PopularesComponent,
    TemporadaComponent,
    GenerosComponent,
  ],
  imports: [
    AnimeDiscoveryComponent,
    CommonModule,
    RouterModule,
    FormsModule,
    ReactiveFormsModule,
  ],
  exports: [
    PopularesComponent,
  ],
  providers: [],
})
export class MyanimeModule { }
