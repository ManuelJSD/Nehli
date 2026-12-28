import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { AccessSettings, AccountAccessService, CategoryPolicy, Invite } from '../../services/account-access.service';
import { ActivatedRoute } from '@angular/router';
import { catchError, EMPTY, exhaustMap, Subscription, timer } from 'rxjs';
import { AccountRole, AdminAccount, AdminService, CatalogReview, ReviewIssue, ScanStatus, ServerHealth } from '../../services/admin.service';
import { LoginService } from '../../services/login.service';

const sections = [
  { id: 'resumen', title: 'Resumen', icon: 'th-large' },
  { id: 'usuarios', title: 'Usuarios', icon: 'users' },
  { id: 'biblioteca', title: 'Biblioteca', icon: 'video' },
  { id: 'musica', title: 'Música', icon: 'volume-up' },
  { id: 'integraciones', title: 'Integraciones', icon: 'link' },
  { id: 'descargas', title: 'Descargas', icon: 'download' },
  { id: 'trabajadores', title: 'Trabajadores', icon: 'sitemap' },
  { id: 'sistema', title: 'Sistema', icon: 'server' },
  { id: 'registro', title: 'Registro', icon: 'list' }
] as const;
type AdminSection = typeof sections[number]['id'];

@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
  selector: 'app-admin',
  templateUrl: './admin.component.html',
  styleUrls: ['./admin.component.css', './admin-shell.css']
})
export class AdminComponent implements OnInit, OnDestroy {
  readonly sections = sections;
  section: AdminSection = 'resumen';
  readonly visited = new Set<AdminSection>();
  private readonly routeRequests = new Subscription();
  private polling = new Subscription();
  private reviewFrame?: number;
  @ViewChild('roleDialog', { static: true }) private roleDialog!: ElementRef<HTMLDialogElement>;

  @ViewChild('catalogReview') private reviewSection?: ElementRef<HTMLElement>;
  review?: CatalogReview;
  reviewLoading = false;
  reviewError = '';
  reviewFilter: 'all' | ReviewIssue = 'all';
  reviewQuery = '';
  reviewPage = 0;
  readonly reviewPageSize = 20;
  readonly issueLabels: Record<ReviewIssue, string> = {
    synopsis: 'Sin sinopsis',
    cover: 'Sin portada propia',
    match: 'Sin coincidencia fiable',
    pending: 'Pendiente de comprobar'
  };
  private reviewRequest?: Subscription;

  @ViewChild('accessDialog', { static: true }) private accessDialog!: ElementRef<HTMLDialogElement>;
  accessSettings?: AccessSettings;
  accessBusy = false;
  scans?: Record<'video' | 'music', ScanStatus>;
  readonly scanKinds = ['video', 'music'] as const;
  scanError = '';
  health?: ServerHealth;
  healthError = '';
  private readonly scanRequests = new Subscription();
  accessError = '';
  accessAccount?: AdminAccount;
  deniedCategories: string[] = [];
  musicAllowed = true;
  private accessRequest?: Subscription;

  invites: Invite[] = [];
  inviteEmail = '';
  inviteUrl = '';
  inviteError = '';
  inviteBusy = false;
  revokeTarget?: string;
  private inviteRequest?: Subscription;

  accounts: AdminAccount[] = [];
  accountId = this.login.accountId;
  query = '';
  filter: 'all' | AccountRole = 'all';
  loading = true;
  saving = false;
  error = '';
  status = '';
  roleError = '';
  selected?: AdminAccount;
  nextRole?: AccountRole;
  private listRequest?: Subscription;
  private roleRequest?: Subscription;

  constructor(private api: AdminService, private login: LoginService, private route: ActivatedRoute, private access: AccountAccessService) {}

  ngOnInit(): void {
    this.routeRequests.add(this.route.fragment.subscribe(fragment => {
      const section = fragment === 'review' ? 'biblioteca' : this.sections.find(item => item.id === fragment)?.id ?? 'resumen';
      this.section = section;
      this.visited.add(section);
      this.poll(section);
      if (section === 'resumen' || section === 'usuarios') {
        this.load();
        this.loadAccessSettings();
      }
      if (section === 'usuarios') this.loadInvites();
      if (fragment === 'review') {
        this.loadReview();
        this.reviewFrame = requestAnimationFrame(() => this.reviewSection?.nativeElement.scrollIntoView());
      }
    }));
  }

  private poll(section: AdminSection): void {
    this.polling.unsubscribe();
    this.polling = new Subscription();
    if (section === 'biblioteca') {
      this.polling.add(timer(0, 2000).pipe(exhaustMap(() => this.api.scanStatus().pipe(
        catchError(() => { this.scanError = 'No se pudo consultar el estado de los escaneos.'; return EMPTY; })
      ))).subscribe(data => { this.scans = data; this.scanError = ''; }));
    }
    if (section === 'sistema') {
      this.polling.add(timer(0, 10000).pipe(exhaustMap(() => this.api.serverHealth().pipe(
        catchError(() => { this.healthError = 'No se pudo consultar el estado del servidor.'; return EMPTY; })
      ))).subscribe(data => { this.health = data; this.healthError = ''; }));
    }
  }

  ngOnDestroy(): void {
    this.routeRequests.unsubscribe();
    this.polling.unsubscribe();
    if (this.reviewFrame !== undefined) cancelAnimationFrame(this.reviewFrame);
    this.scanRequests.unsubscribe();
    this.listRequest?.unsubscribe();
    this.roleRequest?.unsubscribe();
    this.reviewRequest?.unsubscribe();
    this.inviteRequest?.unsubscribe();
    this.accessRequest?.unsubscribe();
  }

  get adminCount(): number {
    return this.accounts.filter(account => account.role === 'admin').length;
  }

  get pendingCount(): number {
    return Object.values(this.accessSettings?.accounts ?? {}).filter(policy => policy?.pending).length;
  }

  formatStorage(bytes: number | null): string {
    if (bytes === null) return 'No disponible';
    if (bytes < 1024 ** 3) return (bytes / 1024 ** 2).toLocaleString('es', { maximumFractionDigits: 1 }) + ' MiB';
    return (bytes / 1024 ** 3).toLocaleString('es', { maximumFractionDigits: 1 }) + ' GiB';
  }

  scanLabel(kind: 'video' | 'music', status: ScanStatus): string {
    const progress = status.progress;
    if (progress?.phase === 'discovering') {
      return progress.processed
        ? `Explorando carpetas… ${progress.processed} ${progress.processed === 1 ? 'archivo encontrado' : 'archivos encontrados'}`
        : 'Explorando carpetas…';
    }
    if (progress?.phase === 'reading') {
      return progress.total
        ? `Leyendo pistas… ${progress.processed} de ${progress.total}`
        : 'Leyendo pistas…';
    }
    if (kind === 'video') {
      return progress?.processed
        ? `Explorando la biblioteca… ${progress.processed} ${progress.processed === 1 ? 'archivo revisado' : 'archivos revisados'}`
        : 'Explorando la biblioteca…';
    }
    return 'Escaneando…';
  }

  scanPercent(status: ScanStatus): number | null {
    const progress = status.progress;
    if (!progress?.total || progress.total <= 0) return null;
    return Math.min(100, Math.round(progress.processed / progress.total * 100));
  }

  get visibleAccounts(): AdminAccount[] {
    const query = this.query.trim().toLocaleLowerCase('es');
    return this.accounts.filter(account =>
      (this.filter === 'all' || this.filter === account.role) && account.username.toLocaleLowerCase('es').includes(query)
    );
  }

  load(): void {
    this.listRequest?.unsubscribe();
    this.loading = true;
    this.error = '';
    this.listRequest = this.api.listAccounts().subscribe({
      next: ({ data }) => {
        this.accounts = data;
        this.loading = false;
      },
      error: response => {
        this.loading = false;
        this.error = response.status === 403 ? 'Esta cuenta ya no tiene acceso al panel.' : 'No se pudieron cargar las cuentas.';
      }
    });
  }

  loadReview(): void {
    if (this.reviewLoading) return;
    this.reviewLoading = true;
    this.reviewError = '';
    this.reviewRequest = this.api.getCatalogReview().subscribe({
      next: review => {
        this.review = review;
        this.reviewPage = 0;
        this.reviewLoading = false;
      },
      error: () => {
        this.reviewError = 'No se pudo revisar la Biblioteca. Vuelve a intentarlo.';
        this.reviewLoading = false;
      }
    });
  }

  get reviewResults() {
    const search = this.reviewQuery.trim().toLocaleLowerCase('es');
    return (this.review?.entries || []).filter(entry =>
      (this.reviewFilter === 'all' || entry.issues.includes(this.reviewFilter)) &&
      (entry.title + ' ' + entry.category).toLocaleLowerCase('es').includes(search)
    );
  }

  get reviewPageEntries() {
    const start = this.reviewPage * this.reviewPageSize;
    return this.reviewResults.slice(start, start + this.reviewPageSize);
  }

  startScan(kind: 'video' | 'music'): void {
    const status = this.scans?.[kind];
    if (!status || status.scanning || !status.available) return;
    status.scanning = true;
    this.scanError = '';
    this.scanRequests.add(this.api.startScan(kind).subscribe({
      error: () => { status.scanning = false; this.scanError = 'No se pudo iniciar el escaneo.'; }
    }));
  }

  loadAccessSettings(): void {
    this.accessBusy = true;
    this.accessError = '';
    this.accessRequest = this.access.settings().subscribe({
      next: settings => { this.accessSettings = settings; this.accessBusy = false; },
      error: () => { this.accessError = 'No se pudieron cargar los permisos.'; this.accessBusy = false; }
    });
  }

  setApproval(value: boolean): void {
    if (!this.accessSettings || this.accessBusy) return;
    this.accessBusy = true;
    this.accessError = '';
    this.accessRequest = this.access.setApproval(value).subscribe({
      next: () => { this.accessSettings!.approvalRequired = value; this.accessBusy = false; },
      error: () => { this.accessError = 'No se pudo cambiar la aprobación de altas.'; this.accessBusy = false; }
    });
  }

  approve(account: AdminAccount): void {
    this.savePolicy(account, { pending: false });
  }

  editCategories(account: AdminAccount): void {
    if (!this.accessSettings || this.accessBusy) return;
    this.accessAccount = account;
    const permissions = this.accessSettings.accounts[account.id];
    this.deniedCategories = [...(permissions?.deniedCategories || [])];
    this.musicAllowed = permissions?.musicAllowed ?? true;
    this.accessError = '';
    this.accessDialog.nativeElement.showModal();
  }

  toggleCategory(category: string, allowed: boolean): void {
    this.deniedCategories = allowed ? this.deniedCategories.filter(value => value !== category)
      : [...this.deniedCategories, category];
  }

  saveCategories(): void {
    if (this.accessAccount) this.savePolicy(this.accessAccount, { deniedCategories: this.deniedCategories, musicAllowed: this.musicAllowed });
  }

  private savePolicy(account: AdminAccount, changes: Partial<CategoryPolicy>): void {
    const settings = this.accessSettings;
    if (!settings || this.accessBusy) return;
    this.accessBusy = true;
    this.accessError = '';
    this.accessRequest = this.access.updatePolicy(account.id, changes).subscribe({
      next: () => {
        settings.accounts[account.id] = { pending: false, deniedCategories: [], ...settings.accounts[account.id], ...changes };
        this.accessBusy = false;
        if (changes.deniedCategories) this.accessDialog.nativeElement.close();
        this.status = changes.deniedCategories ? 'Permisos actualizados para ' + account.username + '.'
          : 'Cuenta aprobada: ' + account.username + '.';
      },
      error: response => {
        this.accessBusy = false;
        this.accessError = response.error?.error || 'No se pudo actualizar la cuenta.';
      }
    });
  }

  loadInvites(): void {
    this.inviteBusy = true;
    this.inviteRequest = this.access.listInvites().subscribe({
      next: invites => { this.invites = invites; this.inviteBusy = false; },
      error: () => { this.inviteBusy = false; this.inviteError = 'No se pudieron cargar las invitaciones.'; }
    });
  }

  createInvite(): void {
    if (this.inviteBusy) return;
    this.inviteBusy = true;
    this.inviteError = '';
    this.inviteUrl = '';
    this.inviteRequest = this.access.invite(this.inviteEmail).subscribe({
      next: ({ token }) => {
        const url = new URL('register', document.baseURI);
        url.hash = token;
        this.inviteUrl = url.href;
        this.inviteEmail = '';
        this.loadInvites();
      },
      error: response => {
        this.inviteBusy = false;
        this.inviteError = response.error?.error || 'No se pudo crear la invitación.';
      }
    });
  }

  revokeInvite(id: string): void {
    if (this.inviteBusy || this.revokeTarget !== id) return;
    this.inviteBusy = true;
    this.inviteError = '';
    this.inviteRequest = this.access.revoke(id).subscribe({
      next: () => {
        this.invites = this.invites.filter(invite => invite.id !== id);
        this.revokeTarget = undefined;
        this.inviteUrl = '';
        this.inviteBusy = false;
      },
      error: () => { this.inviteBusy = false; this.inviteError = 'No se pudo revocar la invitación.'; }
    });
  }

  requestRole(account: AdminAccount): void {
    this.selected = account;
    this.nextRole = account.role === 'admin' ? 'user' : 'admin';
    this.roleError = '';
    this.status = '';
    this.roleDialog.nativeElement.showModal();
  }

  closeRoleDialog(): void {
    if (!this.saving) this.roleDialog.nativeElement.close();
  }

  applyRole(): void {
    const account = this.selected;
    const role = this.nextRole;
    if (!account || !role || this.saving) return;
    this.saving = true;
    this.roleError = '';
    this.roleRequest = this.api.updateRole(account.id, role).subscribe({
      next: () => {
        this.accounts = this.accounts.map(item => item.id === account.id ? { ...item, role } : item);
        this.status = 'Rol actualizado para ' + account.username + '.';
        this.saving = false;
        this.closeRoleDialog();
      },
      error: response => {
        this.saving = false;
        this.roleError = response.error?.error || 'No se pudo cambiar el rol.';
      }
    });
  }
}
