export interface Video {
  [category: string]: {
    [subcategory: string]: {
      folders: any;
      videos: { name: string; relPath: string; addedAt?: number }[];
      thumbnails: string[];
    };
  };
}

export interface listVideos {
  [subfolder: string]: {
    videos: string[];
    thumbnails: string[];
  } | { error: string };
}

export interface VideoTrack {
  index: number;
  title: string;
  language: string;
  codec: string;
  default: boolean;
  image?: boolean;
}

export interface VideoChapter { start: number; end?: number; title: string; }
export type VideoQuality = '720p' | '480p';

export interface VideoMetadata {
  chapters?: VideoChapter[];
  opening?: { start: number; end: number };
  ending?: { start: number; end: number };
  qualities?: VideoQuality[];
  audios: VideoTrack[];
  subtitles: VideoTrack[];
  directPlay: boolean;
  prepared?: boolean;
  duration: number;
}

export interface WatchProgress {
  path: string;
  position: number;
  duration: number;
  completed: boolean;
}

export interface AnimeMatch {
  id: number;
  season?: number;
  title: string;
  year?: number;
  coverUrl?: string;
}

export interface CatalogEdit {
  previousAnimeTitle?: string;
  title?: string;
  synopsis?: string;
  match?: AnimeMatch;
  hasImage: boolean;
}
