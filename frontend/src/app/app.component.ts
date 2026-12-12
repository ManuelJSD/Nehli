import { ChangeDetectionStrategy, Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterOutlet } from '@angular/router';
import { ComponentsModule } from './components/components.module';
import { LoginService } from './services/login.service';
import { AnimeChatComponent } from './components/myanime/components/anime-chat/anime-chat.component';

@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: true,
  imports: [CommonModule, RouterOutlet, ComponentsModule, AnimeChatComponent],
  selector: 'app-root',
  templateUrl: './app.component.html',
  styleUrls: ['./app.component.css']
})
export class AppComponent {
  title = 'nehli';

  constructor(public loginService: LoginService) {}
}
