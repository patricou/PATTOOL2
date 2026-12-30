import { Component, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, ActivatedRoute, RouterModule } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { NgbModule } from '@ng-bootstrap/ng-bootstrap';
import { MondeSkinPickerComponent } from '../../shared/monde-skin-picker.component';
import { MondeSkinController } from '../../shared/monde-skin.controller';
import { MONDE_SKIN_HOST } from '../../shared/monde-skin-host';

@Component({
  selector: 'app-acces-refuse-evenement',
  templateUrl: './acces-refuse-evenement.component.html',
  styleUrls: ['./acces-refuse-evenement.component.css'],
  host: { ...MONDE_SKIN_HOST, class: 'pat-skin-host pat-family-page' },
  standalone: true,
  imports: [MondeSkinPickerComponent, CommonModule, RouterModule, TranslateModule, NgbModule]
})
export class AccesRefuseEvenementComponent implements OnInit, OnDestroy {
  readonly skin = new MondeSkinController();

  eventId: string | null = null;

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    public translate: TranslateService
  ) {
    this.eventId = this.route.snapshot.paramMap.get('id');
  }

  ngOnInit(): void {
    this.skin.start();
  }

  ngOnDestroy(): void {
    this.skin.stop();
  }

  goToActivities(): void {
    this.router.navigate(['/even']);
  }
}
