export interface Category {
  id: string;
  name: string;
  color: string;
}

export interface MediaMeta {
  id: string;
  name: string;
  type: string;
  size: number;
  createdAt: string;
}

export interface MediaAttachment extends MediaMeta {
  promptId: string;
  blob: Blob;
}

export interface BackupMedia extends MediaMeta {
  promptId: string;
  data: string;
}

export interface Prompt {
  id: string;
  title: string;
  content: string;
  categoryId: string;
  tags: string[];
  notes: string;
  favorite: boolean;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string | null;
  useCount: number;
  exampleKey?: string;
  media?: MediaMeta[];
}

export interface Snapshot {
  prompts: Prompt[];
  categories: Category[];
}

export interface Backup extends Snapshot {
  format: "promptbox";
  version: 1 | 2;
  exportedAt: string;
  media?: BackupMedia[];
}
