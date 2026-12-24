export type TranscriptSegment={start:number;end:number;text:string};
export type Transcript={id:string;title:string;createdAt:string;language:string|null;duration:number;text:string;segments:TranscriptSegment[];source:"upload"|"shared"};
export type LinkPreview={valid:boolean;embedAvailable:boolean;title?:string|null;author?:string|null;thumbnail?:string|null;message:string};