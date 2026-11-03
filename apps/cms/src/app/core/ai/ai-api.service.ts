import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import type {
  AiAssignmentsBody,
  AiAvailability,
  AiCampaignConfig,
  AiConnectionTest,
  AiLimitsBody,
  AiProfile,
  AiProfileUsage,
  AiTask,
  AiTrialResult,
  AiUsageGroup,
  AiUsageReport,
  CreateAiProfileBody,
  UpdateAiProfileBody,
} from './ai.types';

export interface AiUsageQuery {
  from?: string;
  to?: string;
  groupBy?: AiUsageGroup;
}

/** Admin access to LLM profiles and to each campaign's AI setup and usage. */
@Injectable({ providedIn: 'root' })
export class AiApiService {
  private readonly http = inject(HttpClient);
  private readonly base = environment.apiBaseUrl;

  private profilesUrl(): string {
    return `${this.base}/ai/profiles`;
  }

  private campaignUrl(campaignId: string): string {
    return `${this.base}/campaigns/${campaignId}/ai`;
  }

  listProfiles(): Observable<AiProfile[]> {
    return this.http.get<AiProfile[]>(this.profilesUrl());
  }

  createProfile(body: CreateAiProfileBody): Observable<AiProfile> {
    return this.http.post<AiProfile>(this.profilesUrl(), body);
  }

  updateProfile(profileId: string, body: UpdateAiProfileBody): Observable<AiProfile> {
    return this.http.patch<AiProfile>(`${this.profilesUrl()}/${profileId}`, body);
  }

  deleteProfile(profileId: string): Observable<void> {
    return this.http.delete<void>(`${this.profilesUrl()}/${profileId}`);
  }

  testProfile(profileId: string): Observable<AiConnectionTest> {
    return this.http.post<AiConnectionTest>(`${this.profilesUrl()}/${profileId}/test`, {});
  }

  profilesUsage(): Observable<AiProfileUsage[]> {
    return this.http.get<AiProfileUsage[]>(`${this.base}/ai/usage/profiles`);
  }

  getConfig(campaignId: string): Observable<AiCampaignConfig> {
    return this.http.get<AiCampaignConfig>(`${this.campaignUrl(campaignId)}/config`);
  }

  linkProfile(campaignId: string, profileId: string): Observable<AiCampaignConfig> {
    return this.http.put<AiCampaignConfig>(
      `${this.campaignUrl(campaignId)}/config/profiles/${profileId}`,
      {},
    );
  }

  unlinkProfile(campaignId: string, profileId: string): Observable<void> {
    return this.http.delete<void>(`${this.campaignUrl(campaignId)}/config/profiles/${profileId}`);
  }

  updateAssignments(campaignId: string, body: AiAssignmentsBody): Observable<AiCampaignConfig> {
    return this.http.patch<AiCampaignConfig>(
      `${this.campaignUrl(campaignId)}/config/assignments`,
      body,
    );
  }

  updateLimits(campaignId: string, body: AiLimitsBody): Observable<AiCampaignConfig> {
    return this.http.patch<AiCampaignConfig>(`${this.campaignUrl(campaignId)}/config/limits`, body);
  }

  availability(campaignId: string): Observable<AiAvailability> {
    return this.http.get<AiAvailability>(`${this.campaignUrl(campaignId)}/availability`);
  }

  trial(campaignId: string, task: AiTask, prompt: string): Observable<AiTrialResult> {
    return this.http.post<AiTrialResult>(`${this.campaignUrl(campaignId)}/trial`, { task, prompt });
  }

  usage(campaignId: string, query: AiUsageQuery = {}): Observable<AiUsageReport> {
    let params = new HttpParams();
    if (query.from) params = params.set('from', query.from);
    if (query.to) params = params.set('to', query.to);
    if (query.groupBy) params = params.set('groupBy', query.groupBy);
    return this.http.get<AiUsageReport>(`${this.campaignUrl(campaignId)}/usage`, { params });
  }
}
