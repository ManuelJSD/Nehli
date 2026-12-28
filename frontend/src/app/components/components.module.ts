import { DelugeSettingsComponent } from './admin/deluge-settings.component';
import { MalSettingsComponent } from './admin/mal-settings.component';
import { LocalModelSettingsComponent } from './admin/local-model-settings.component';
import { YouTubeMusicComponent } from './music/youtube-music.component';
import { SynopsisComponent } from './synopsis.component';
import { SynopsisPreferenceComponent } from './synopsis-preference.component';
import { TraktComponent } from './trakt/trakt.component';
import { NgModule } from '@angular/core';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@angular/aria/menu';
import { TrackMenuPopover } from './music/track-menu-popover.directive';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';

import { CatalogThumbnailDirective } from './browser/catalog-thumbnail.directive';
import { BrowserComponent } from './browser/browser.component';
import { FooterComponent } from './footer/footer.component';
import { LoginComponent } from './login/login.component';
import { RegisterComponent } from './register/register.component';
import { VideoComponent } from './video/video.component';
import { WelcomeComponent } from './welcome/welcome.component';
import { MyanimeModule } from './myanime/myanime.module';

import { NavbarComponent } from './navbar/navbar.component';
import { RecoveryComponent } from './recovery/recovery.component';
import { SearchComponent } from './search/search.component';
import { MusicComponent } from './music/music.component';
import { MusicPlayerComponent } from './music/music-player.component';
import { MusicImportComponent } from './admin/music-import.component';
import { MusicFilesComponent } from './admin/music-files.component';
import { BackupPanelComponent } from './admin/backup-panel.component';
import { ActivityLogComponent } from './admin/activity-log.component';
import { AdminComponent } from './admin/admin.component';
import { VideoPreparationComponent } from './admin/video-preparation.component';
import { ConversionNodesComponent } from './admin/conversion-nodes.component';

@NgModule({
  declarations: [
    BrowserComponent,
    LoginComponent,
    RegisterComponent,
    WelcomeComponent,
    VideoComponent,
    FooterComponent,
    NavbarComponent,
    MusicImportComponent,
    MusicFilesComponent,
    BackupPanelComponent,
    AdminComponent,
    RecoveryComponent,
    SearchComponent,
    MusicComponent,
    MusicPlayerComponent,
  ],
  imports: [
    CatalogThumbnailDirective,
    SynopsisComponent,
    SynopsisPreferenceComponent,
    VideoPreparationComponent,
    ConversionNodesComponent,
    CommonModule,
    TraktComponent,
    MalSettingsComponent,
    DelugeSettingsComponent,
    LocalModelSettingsComponent,
    YouTubeMusicComponent,
    Menu,
    MenuContent,
    MenuItem,
    MenuTrigger,
    TrackMenuPopover,
    FormsModule,
    ActivityLogComponent,
    RouterModule,
    MyanimeModule,
  ],
  exports: [
    BrowserComponent,
    LoginComponent,
    RegisterComponent,
    WelcomeComponent,
    MyanimeModule,
    VideoComponent,
    FooterComponent,
    NavbarComponent,
    AdminComponent,
    RecoveryComponent,
    SearchComponent,
    MusicComponent,
    MusicPlayerComponent,
  ]
})
export class ComponentsModule { }
