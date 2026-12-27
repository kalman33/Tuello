import { ChangeDetectionStrategy, ChangeDetectorRef, Component, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatDialogActions, MatDialogContent, MatDialogRef, MatDialogTitle } from '@angular/material/dialog';
import { MatFormField } from '@angular/material/form-field';
import { MatIcon } from '@angular/material/icon';
import { MatInput } from '@angular/material/input';
import { MatList, MatListItem } from '@angular/material/list';
import { MatRadioButton, MatRadioGroup } from '@angular/material/radio';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import { MockProfile } from '../models/mock-profile';
import { MockProfilesService } from '../services/mock-profiles.service';

@Component({
  selector: 'mmn-profiles-dialog',
  templateUrl: './profiles-dialog.component.html',
  styleUrls: ['./profiles-dialog.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatDialogTitle, MatDialogContent, MatDialogActions, MatButton, MatIconButton, MatIcon, MatList, MatListItem, MatRadioGroup, MatRadioButton, MatFormField, MatInput, MatTooltip, FormsModule, TranslatePipe]
})
export class ProfilesDialogComponent implements OnInit {
  profiles: MockProfile[] = [];
  activeProfileId: string | null = null;
  editingProfileId: string | null = null;
  editingName = '';
  newProfileName = '';
  isCreating = false;

  constructor(
    public dialogRef: MatDialogRef<ProfilesDialogComponent>,
    private mockProfilesService: MockProfilesService,
    private cdr: ChangeDetectorRef
  ) {}

  async ngOnInit() {
    await this.loadProfiles();
  }

  async loadProfiles() {
    this.profiles = await this.mockProfilesService.getProfiles();
    this.activeProfileId = await this.mockProfilesService.getActiveProfileId();
    this.cdr.detectChanges();
  }

  async onProfileSelect(profileId: string) {
    await this.mockProfilesService.setActiveProfile(profileId);
    this.activeProfileId = profileId;
    this.dialogRef.close({ action: 'switch', profileId });
  }

  startEditing(profile: MockProfile, event: Event) {
    event.stopPropagation();
    this.editingProfileId = profile.id;
    this.editingName = profile.name;
    this.cdr.detectChanges();
  }

  async saveEditing() {
    if (this.editingProfileId && this.editingName.trim()) {
      await this.mockProfilesService.renameProfile(this.editingProfileId, this.editingName.trim());
      this.editingProfileId = null;
      this.editingName = '';
      await this.loadProfiles();
    }
  }

  cancelEditing() {
    this.editingProfileId = null;
    this.editingName = '';
  }

  startCreating() {
    this.isCreating = true;
    this.newProfileName = '';
    this.cdr.detectChanges();
  }

  async createProfile() {
    if (this.newProfileName.trim()) {
      const newProfile = await this.mockProfilesService.createProfile(this.newProfileName.trim());
      this.isCreating = false;
      this.newProfileName = '';
      await this.loadProfiles();
      // Basculer automatiquement sur le nouveau profil
      await this.onProfileSelect(newProfile.id);
    }
  }

  cancelCreating() {
    this.isCreating = false;
    this.newProfileName = '';
  }

  async deleteProfile(profile: MockProfile, event: Event) {
    event.stopPropagation();
    if (this.profiles.length <= 1) {
      return; // Ne pas supprimer le dernier profil
    }
    // À lire avant loadProfiles(), qui remplace activeProfileId par le nouveau profil actif
    const wasActive = profile.id === this.activeProfileId;
    await this.mockProfilesService.deleteProfile(profile.id);
    await this.loadProfiles();

    // Profil actif supprimé : le parent doit charger les mocks du nouveau, sinon l'éditeur
    // garde ceux du profil supprimé et les écrit par-dessus à la modification suivante
    if (wasActive) {
      this.dialogRef.close({ action: 'switch', profileId: this.activeProfileId });
    }
  }

  close() {
    this.dialogRef.close();
  }
}
