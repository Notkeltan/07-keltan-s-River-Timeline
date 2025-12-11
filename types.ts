// River Timeline Types and Interfaces

export interface RiverTimelineSettings {
    // Clustering
    clusteringMethod: 'tags' | 'folders' | 'links' | 'semantic';
    
    // Display
    viewMode: 'streams' | 'single' | 'flow' | 'linear';
    animationSpeed: 'slow' | 'medium' | 'fast';
    flowSpeed: 'lazy' | 'gentle' | 'steady';
    cardSize: 'compact' | 'normal' | 'large';
    showParchmentTexture: boolean;
    previewLength: number;
    includeCanvasInFlow: boolean; // New setting
    
    // Frontmatter fields to display
    displayFields: string[];
    
    // Colors and themes
    useCustomColors: boolean;
    tagColors: Record<string, string>;
    folderColors: Record<string, string>;
    tagEmojis: Record<string, string>;
    folderEmojis: Record<string, string>;
    
    // Review mode
    reviewedFrontmatterKey: string;
    readingListNotePath: string;
    archiveFolderPath: string;
    
    // Performance
    maxNotesToLoad: number;
    enableSmoothScrolling: boolean;
    
    // Storage
    savePositionsToFrontmatter: boolean;
    
    // Audio (stored as 0-100% for user-facing controls)
    ambienceEnabled: boolean;
    ambienceVolume: number;
}

export const DEFAULT_SETTINGS: RiverTimelineSettings = {
    clusteringMethod: 'tags',
    viewMode: 'streams',
    animationSpeed: 'medium',
    flowSpeed: 'gentle',
    cardSize: 'normal',
    showParchmentTexture: true,
    previewLength: 50,
    includeCanvasInFlow: false, // Default to off
    displayFields: ['description', 'summary', 'url'],
    useCustomColors: false,
    tagColors: {},
    folderColors: {},
    tagEmojis: {},
    folderEmojis: {},
    reviewedFrontmatterKey: 'reviewed',
    readingListNotePath: 'Reading List.md',
    archiveFolderPath: 'Archive',
    maxNotesToLoad: 500,
    enableSmoothScrolling: true,
    savePositionsToFrontmatter: false,
    ambienceEnabled: false,
    ambienceVolume: 50
};

export interface NoteCardData {
    id: string;
    path: string;
    title: string;
    preview: string;
    createdAt: number;
    modifiedAt: number;
    tags: string[];
    folder: string;
    links: string[];
    backlinks: string[];
    frontmatter: Record<string, any>;
    noteType: 'regular' | 'url' | 'image' | 'canvas';
    urlDomain?: string;
    urlSummary?: string;
    thumbnailPath?: string;
    canvasPreview?: string;
    isReviewed?: boolean;
    isStarred?: boolean;
}

export interface CardPosition {
    noteId: string;
    x: number;
    y: number;
    streamId: string;
    isExpanded: boolean;
    customOrder?: number;
}

export interface Connection {
    id: string;
    sourceId: string;
    targetId: string;
    label?: string;
    color?: string;
    style: 'solid' | 'dashed' | 'dotted';
}

export interface TopicStream {
    id: string;
    name: string;
    color: string;
    emoji: string;
    notes: string[]; // note IDs
    startY: number;
    endY: number;
    column: number;
}

export interface SpatialCluster {
    id: string;
    label: string;
    noteIds: string[];
    x: number;
    y: number;
    width: number;
    height: number;
    color: string;
}

export interface RiverTimelineData {
    positions: Record<string, CardPosition>;
    connections: Connection[];
    clusters: SpatialCluster[];
    streamAssignments: Record<string, string>; // noteId -> streamId
    lastUpdated: number;
}

export interface FilterState {
    folders: string[];
    tags: string[];
    dateRange: {
        start: number | null;
        end: number | null;
    };
    searchQuery: string;
    showOnlyThisWeek: boolean;
    sortBy: 'created' | 'modified' | 'title' | 'random';
    sortDirection: 'asc' | 'desc';
}

export const DEFAULT_FILTER_STATE: FilterState = {
    folders: [],
    tags: [],
    dateRange: {
        start: null,
        end: null
    },
    searchQuery: '',
    showOnlyThisWeek: false,
    sortBy: 'modified',
    sortDirection: 'desc'
};

// Animation timing based on settings
export const ANIMATION_SPEEDS = {
    slow: {
        card: 500,
        stream: 800,
        connection: 400
    },
    medium: {
        card: 300,
        stream: 500,
        connection: 250
    },
    fast: {
        card: 150,
        stream: 250,
        connection: 100
    }
};

// Card dimensions based on settings
export const CARD_SIZES = {
    compact: {
        width: 220,
        height: 120,
        padding: 10,
        gap: 15
    },
    normal: {
        width: 280,
        height: 160,
        padding: 15,
        gap: 20
    },
    large: {
        width: 350,
        height: 220,
        padding: 20,
        gap: 25
    }
};

// Default topic colors (river-inspired palette)
export const DEFAULT_STREAM_COLORS = [
    '#4A90A4', // Deep teal
    '#7FB069', // Sage green
    '#E07A5F', // Terracotta
    '#81B29A', // Seafoam
    '#F2CC8F', // Sand
    '#3D405B', // Slate
    '#E0AFA0', // Dusty rose
    '#A8DADC', // Pale cyan
    '#457B9D', // Steel blue
    '#F4A261', // Amber
    '#2A9D8F', // Teal
    '#264653', // Deep ocean
];

// Default topic emojis
export const DEFAULT_TOPIC_EMOJIS = [
    '🌊', '🏔️', '🌿', '📚', '💡', '🎯', '🔬', '🎨', 
    '🛠️', '📝', '🌟', '🔮', '🧭', '⚡', '🌈', '🎪'
];

