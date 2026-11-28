export interface LegalSection {
  h: string;
  p?: string[];
  li?: string[];
}

export interface LegalDocument {
  title: string;
  /** Date of this version (YYYY-MM-DD). */
  updated: string;
  intro?: string[];
  sections: LegalSection[];
}
