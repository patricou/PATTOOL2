import { Injectable } from '@angular/core';

export type HomeCardState = 'loading' | 'ready' | 'empty' | 'error';

export interface HomeAgendaItem {
	title: string;
	when: string;
	owner: string;
	kindLabel: string;
	route: string[];
	queryParams: Record<string, string> | null;
	thumbId: string;
	thumb: string;
	daysLeft: number | null;
}

export interface HomeTaskItem {
	title: string;
	listName: string;
	listId: string;
	itemId: string;
	when: string;
	assignee: string;
	owner: string;
	overdue: boolean;
}

export interface HomeNewsItem {
	title: string;
	url: string;
	source: string;
	image: string;
	when: string;
}

export type HomeNewsProvider = 'newsdata' | 'newsapi' | 'rss';

export interface HomePinnedNote {
	id: string;
	title: string;
	content: string;
	color: string;
	owner: string;
	hasPhotos: boolean;
	evenementId?: string;
	calendarAppointmentId?: string;
	todoListId?: string;
}

/** Last home dashboard shown in this browser session. Survives leaving the page, not a full reload. */
export interface HomeDashboardSnapshot {
	lang: string;
	weatherState: HomeCardState;
	weatherTemp: string;
	weatherPlace: string;
	weatherDesc: string;
	weatherFeels: string;
	weatherHumidity: string;
	weatherLat: number | null;
	weatherLon: number | null;
	weatherAltitude: number | null;
	weatherFromGps?: boolean;
	weatherRegion: 'france' | 'switzerland' | 'other';
	weatherClim: boolean;
	weatherSource: 'meteofrance' | 'meteoswiss' | 'open-meteo';
	weatherStation: string;
	weatherStationLat: number | null;
	weatherStationLon: number | null;
	weatherStationAlt: number | null;
	weatherTempC: number | null;
	weatherObservedAt: string;
	weatherOmTempC: number | null;
	weatherOmObservedAt: string;
	userAddress: string;
	userLabel: string;
	userLogin: string;
	userSeen: string;
	agendaState: HomeCardState;
	activities: HomeAgendaItem[];
	appointments: HomeAgendaItem[];
	agendaExtra: number;
	taskState: HomeCardState;
	tasks: HomeTaskItem[];
	newsState: HomeCardState;
	news: HomeNewsItem[];
	newsProvider: HomeNewsProvider;
	notesState?: HomeCardState;
	homeNotes?: HomePinnedNote[];
}

@Injectable({ providedIn: 'root' })
export class HomeDashboardCacheService {
	snapshot: HomeDashboardSnapshot | null = null;
	/** Bumped by a full reload so an older visit cannot overwrite the cache. */
	epoch = 0;
	/** Activity photo object URLs. Kept here so leaving the page does not revoke them. */
	readonly activityThumbs = new Map<string, string>();
}
