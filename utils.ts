// River Timeline Utility Functions

import { TFile, Vault, MetadataCache, parseFrontMatterTags, FrontMatterCache } from 'obsidian';
import { 
    NoteCardData, 
    TopicStream, 
    DEFAULT_STREAM_COLORS, 
    DEFAULT_TOPIC_EMOJIS,
    RiverTimelineSettings,
    RiverTimelineData,
    CardPosition,
    Connection,
    SpatialCluster
} from './types';

/**
 * Extract note data from a file
 */
export async function extractNoteData(
    file: TFile,
    vault: Vault,
    metadataCache: MetadataCache,
    settings: RiverTimelineSettings
): Promise<NoteCardData> {
    const startTime = performance.now();
    
    // Handle canvas files specially - don't load content, just show the name
    if (file.extension.toLowerCase() === 'canvas') {
        const duration = performance.now() - startTime;
        if (duration > 100) {
            console.warn(`River Timeline: Slow note extraction for ${file.path}: ${duration.toFixed(2)}ms`);
        }
        
        return {
            id: file.path,
            path: file.path,
            title: file.basename,
            preview: '', // No preview for canvas files
            createdAt: file.stat.ctime,
            modifiedAt: file.stat.mtime,
            tags: [],
            folder: file.parent?.path || '',
            links: [],
            backlinks: [],
            frontmatter: {},
            noteType: 'canvas',
            urlDomain: undefined,
            urlSummary: undefined,
            thumbnailPath: undefined,
            canvasPreview: undefined, // No canvas preview - just show filename
            isReviewed: false,
            isStarred: false
        };
    }
    
    const content = await vault.cachedRead(file);
    const metadata = metadataCache.getFileCache(file);
    const frontmatter = metadata?.frontmatter || {};
    
    // Determine note type
    let noteType: NoteCardData['noteType'] = 'regular';
    let urlDomain: string | undefined;
    let urlSummary: string | undefined;
    let thumbnailPath: string | undefined;
    let canvasPreview: string | undefined;
    
    // Check for URL note
    if (frontmatter.url) {
        noteType = 'url';
        try {
            const url = new URL(frontmatter.url);
            urlDomain = url.hostname.replace('www.', '');
        } catch {
            urlDomain = frontmatter.url;
        }
        urlSummary = frontmatter.summary || frontmatter.description || '';
    }
    
    // Check for embedded images
    const embeddedImages = metadata?.embeds?.filter(e => 
        /\.(png|jpg|jpeg|gif|webp|svg)$/i.test(e.link)
    ) || [];
    
    if (embeddedImages.length > 0 && noteType === 'regular') {
        noteType = 'image';
        thumbnailPath = embeddedImages[0].link;
    }
    
    // Check frontmatter for image
    if (frontmatter.image || frontmatter.thumbnail || frontmatter.cover) {
        noteType = 'image';
        thumbnailPath = frontmatter.image || frontmatter.thumbnail || frontmatter.cover;
    }
    
    // Extract preview text
    let preview = '';
    if (frontmatter.description) {
        preview = frontmatter.description;
    } else {
        // Get content without frontmatter
        const contentWithoutFrontmatter = content.replace(/^---[\s\S]*?---\n?/, '');
        const words = contentWithoutFrontmatter
            .replace(/[#*`\[\]()]/g, '')
            .split(/\s+/)
            .filter(w => w.length > 0);
        preview = words.slice(0, settings.previewLength).join(' ');
        if (words.length > settings.previewLength) {
            preview += '...';
        }
    }
    
    // Extract tags
    const tags: string[] = [];
    if (metadata?.tags) {
        tags.push(...metadata.tags.map(t => t.tag.replace('#', '')));
    }
    if (frontmatter.tags) {
        const fmTags = parseFrontMatterTags(frontmatter as FrontMatterCache);
        if (fmTags) {
            tags.push(...fmTags.map(t => t.replace('#', '')));
        }
    }
    
    // Extract links
    const links = metadata?.links?.map(l => l.link) || [];
    
    // Skip expensive backlinks calculation - it's O(n²) and can crash with large vaults
    // Backlinks are only used for 'links' clustering which can work with forward links only
    const backlinks: string[] = [];

    const duration = performance.now() - startTime;
    if (duration > 100) {
        console.warn(`River Timeline: Slow note extraction for ${file.path}: ${duration.toFixed(2)}ms`);
    } else if (Math.random() < 0.01) {
        // Log 1% of fast notes just to verify activity
        console.log(`River Timeline: Note extracted: ${file.path} (${duration.toFixed(2)}ms)`);
    }
    
    return {
        id: file.path,
        path: file.path,
        title: file.basename,
        preview,
        createdAt: file.stat.ctime,
        modifiedAt: file.stat.mtime,
        tags: [...new Set(tags)], // dedupe
        folder: file.parent?.path || '',
        links,
        backlinks,
        frontmatter,
        noteType,
        urlDomain,
        urlSummary,
        thumbnailPath,
        canvasPreview,
        isReviewed: frontmatter[settings.reviewedFrontmatterKey] === true,
        isStarred: frontmatter.starred === true || frontmatter.favorite === true
    };
}

/**
 * Cluster notes into topic streams based on the selected method
 */
export function clusterNotesIntoStreams(
    notes: NoteCardData[],
    method: RiverTimelineSettings['clusteringMethod'],
    settings: RiverTimelineSettings
): TopicStream[] {
    console.time('River Timeline: Clustering');
    const streamMap = new Map<string, NoteCardData[]>();
    
    try {
        switch (method) {
        case 'tags':
            // Group by primary tag (first tag)
            for (const note of notes) {
                const primaryTag = note.tags[0] || 'untagged';
                if (!streamMap.has(primaryTag)) {
                    streamMap.set(primaryTag, []);
                }
                streamMap.get(primaryTag)!.push(note);
            }
            break;
            
        case 'folders':
            // Group by parent folder
            for (const note of notes) {
                const folder = note.folder || 'root';
                if (!streamMap.has(folder)) {
                    streamMap.set(folder, []);
                }
                streamMap.get(folder)!.push(note);
            }
            break;
            
        case 'links':
            // Group by link clusters (connected components)
            const visited = new Set<string>();
            const clusters: NoteCardData[][] = [];
            
            for (const note of notes) {
                if (visited.has(note.id)) continue;
                
                const cluster: NoteCardData[] = [];
                const queue = [note];
                
                while (queue.length > 0) {
                    const current = queue.shift()!;
                    if (visited.has(current.id)) continue;
                    
                    visited.add(current.id);
                    cluster.push(current);
                    
                    // Add linked notes
                    for (const link of current.links) {
                        const linkedNote = notes.find(n => 
                            n.path.includes(link) || n.title === link
                        );
                        if (linkedNote && !visited.has(linkedNote.id)) {
                            queue.push(linkedNote);
                        }
                    }
                    
                    // Add backlinked notes
                    for (const backlink of current.backlinks) {
                        const backlinkNote = notes.find(n => n.path === backlink);
                        if (backlinkNote && !visited.has(backlinkNote.id)) {
                            queue.push(backlinkNote);
                        }
                    }
                }
                
                if (cluster.length > 0) {
                    clusters.push(cluster);
                }
            }
            
            // Name clusters by most common tag or folder
            clusters.forEach((cluster, i) => {
                const tagCounts = new Map<string, number>();
                for (const note of cluster) {
                    for (const tag of note.tags) {
                        tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
                    }
                }
                
                let clusterName = `Cluster ${i + 1}`;
                if (tagCounts.size > 0) {
                    clusterName = [...tagCounts.entries()]
                        .sort((a, b) => b[1] - a[1])[0][0];
                }
                
                streamMap.set(clusterName, cluster);
            });
            break;
            
        case 'semantic':
            // Simple semantic clustering based on shared words in title/preview
            const wordSets = notes.map(note => {
                const text = `${note.title} ${note.preview}`.toLowerCase();
                const words = text.split(/\W+/).filter(w => w.length > 3);
                return { note, words: new Set(words) };
            });
            
            const semanticClusters: NoteCardData[][] = [];
            const semanticVisited = new Set<string>();
            
            for (const { note, words } of wordSets) {
                if (semanticVisited.has(note.id)) continue;
                
                const cluster = [note];
                semanticVisited.add(note.id);
                
                // Find similar notes
                for (const other of wordSets) {
                    if (semanticVisited.has(other.note.id)) continue;
                    
                    // Calculate Jaccard similarity
                    const intersection = [...words].filter(w => other.words.has(w)).length;
                    const union = new Set([...words, ...other.words]).size;
                    const similarity = union > 0 ? intersection / union : 0;
                    
                    if (similarity > 0.15) { // Threshold for similarity
                        cluster.push(other.note);
                        semanticVisited.add(other.note.id);
                    }
                }
                
                semanticClusters.push(cluster);
            }
            
            semanticClusters.forEach((cluster, i) => {
                // Name by most common words
                const allWords: string[] = [];
                for (const note of cluster) {
                    allWords.push(...note.title.toLowerCase().split(/\W+/));
                }
                
                const wordCounts = new Map<string, number>();
                for (const word of allWords) {
                    if (word.length > 3) {
                        wordCounts.set(word, (wordCounts.get(word) || 0) + 1);
                    }
                }
                
                const topWord = [...wordCounts.entries()]
                    .sort((a, b) => b[1] - a[1])[0]?.[0] || `Topic ${i + 1}`;
                
                streamMap.set(topWord, cluster);
            });
            break;
    }
    } finally {
        console.timeEnd('River Timeline: Clustering');
    }
    
    // Convert to TopicStream array
    const streams: TopicStream[] = [];
    let column = 0;
    let currentY = 0;
    
    const sortedStreams = [...streamMap.entries()]
        .sort((a, b) => b[1].length - a[1].length); // Largest streams first
    
    for (const [name, streamNotes] of sortedStreams) {
        // Sort notes within stream by date
        streamNotes.sort((a, b) => b.modifiedAt - a.modifiedAt);
        
        const colorIndex = streams.length % DEFAULT_STREAM_COLORS.length;
        const emojiIndex = streams.length % DEFAULT_TOPIC_EMOJIS.length;
        
        // Check for custom colors/emojis
        let color = DEFAULT_STREAM_COLORS[colorIndex];
        let emoji = DEFAULT_TOPIC_EMOJIS[emojiIndex];
        
        if (method === 'tags' && settings.tagColors[name]) {
            color = settings.tagColors[name];
        }
        if (method === 'folders' && settings.folderColors[name]) {
            color = settings.folderColors[name];
        }
        if (method === 'tags' && settings.tagEmojis[name]) {
            emoji = settings.tagEmojis[name];
        }
        if (method === 'folders' && settings.folderEmojis[name]) {
            emoji = settings.folderEmojis[name];
        }
        
        streams.push({
            id: `stream-${streams.length}`,
            name,
            color,
            emoji,
            notes: streamNotes.map(n => n.id),
            startY: currentY,
            endY: currentY + streamNotes.length * 200, // Approximate height
            column: column % 3 // Max 3 columns
        });
        
        currentY += streamNotes.length * 200;
        column++;
    }
    
    return streams;
}

/**
 * Get notes from the last 7 days
 */
export function filterThisWeeksNotes(notes: NoteCardData[]): NoteCardData[] {
    const oneWeekAgo = Date.now() - (7 * 24 * 60 * 60 * 1000);
    return notes.filter(note => 
        note.createdAt >= oneWeekAgo || note.modifiedAt >= oneWeekAgo
    );
}

/**
 * Filter notes by various criteria
 */
export function filterNotes(
    notes: NoteCardData[],
    folders: string[],
    tags: string[],
    dateRange: { start: number | null; end: number | null },
    searchQuery: string
): NoteCardData[] {
    return notes.filter(note => {
        // Folder filter
        if (folders.length > 0 && !folders.some(f => note.folder.startsWith(f))) {
            return false;
        }
        
        // Tag filter
        if (tags.length > 0 && !tags.some(t => note.tags.includes(t))) {
            return false;
        }
        
        // Date range filter
        if (dateRange.start && note.modifiedAt < dateRange.start) {
            return false;
        }
        if (dateRange.end && note.modifiedAt > dateRange.end) {
            return false;
        }
        
        // Search query
        if (searchQuery) {
            const query = searchQuery.toLowerCase();
            const searchText = `${note.title} ${note.preview} ${note.tags.join(' ')}`.toLowerCase();
            if (!searchText.includes(query)) {
                return false;
            }
        }
        
        return true;
    });
}

/**
 * Sort notes by various criteria
 */
export function sortNotes(
    notes: NoteCardData[],
    sortBy: 'created' | 'modified' | 'title' | 'random',
    direction: 'asc' | 'desc'
): NoteCardData[] {
    // For random sort, shuffle the array using Fisher-Yates algorithm
    if (sortBy === 'random') {
        const shuffled = [...notes];
        for (let i = shuffled.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
        }
        return shuffled;
    }
    
    const sorted = [...notes].sort((a, b) => {
        let comparison = 0;
        
        switch (sortBy) {
            case 'created':
                comparison = a.createdAt - b.createdAt;
                break;
            case 'modified':
                comparison = a.modifiedAt - b.modifiedAt;
                break;
            case 'title':
                comparison = a.title.localeCompare(b.title);
                break;
        }
        
        return direction === 'desc' ? -comparison : comparison;
    });
    
    return sorted;
}

/**
 * Get all unique tags from notes
 */
export function getAllTags(notes: NoteCardData[]): string[] {
    const tags = new Set<string>();
    for (const note of notes) {
        for (const tag of note.tags) {
            tags.add(tag);
        }
    }
    return [...tags].sort();
}

/**
 * Get all unique folders from notes
 */
export function getAllFolders(notes: NoteCardData[]): string[] {
    const folders = new Set<string>();
    for (const note of notes) {
        if (note.folder) {
            folders.add(note.folder);
        }
    }
    return [...folders].sort();
}

/**
 * Format date for display
 */
export function formatDate(timestamp: number): string {
    const date = new Date(timestamp);
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
    
    if (diffDays === 0) {
        return 'Today';
    } else if (diffDays === 1) {
        return 'Yesterday';
    } else if (diffDays < 7) {
        return `${diffDays} days ago`;
    } else if (diffDays < 30) {
        const weeks = Math.floor(diffDays / 7);
        return `${weeks} week${weeks > 1 ? 's' : ''} ago`;
    } else {
        return date.toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: date.getFullYear() !== now.getFullYear() ? 'numeric' : undefined
        });
    }
}

/**
 * Generate a unique ID
 */
export function generateId(): string {
    return `${Date.now()}-${Math.random().toString(36).substring(2, 11)}`;
}

/**
 * Load river timeline data from storage
 */
export async function loadTimelineData(vault: Vault): Promise<RiverTimelineData> {
    const defaultData: RiverTimelineData = {
        positions: {},
        connections: [],
        clusters: [],
        streamAssignments: {},
        lastUpdated: Date.now()
    };
    
    try {
        const dataPath = '.river-timeline.json';
        const file = vault.getAbstractFileByPath(dataPath);
        
        if (file instanceof TFile) {
            const content = await vault.read(file);
            return { ...defaultData, ...JSON.parse(content) };
        }
    } catch (e) {
        console.log('River Timeline: No existing data file, using defaults');
    }
    
    return defaultData;
}

/**
 * Save river timeline data to storage
 */
export async function saveTimelineData(vault: Vault, data: RiverTimelineData): Promise<void> {
    const dataPath = '.river-timeline.json';
    data.lastUpdated = Date.now();
    
    try {
        const file = vault.getAbstractFileByPath(dataPath);
        
        if (file instanceof TFile) {
            await vault.modify(file, JSON.stringify(data, null, 2));
        } else {
            await vault.create(dataPath, JSON.stringify(data, null, 2));
        }
    } catch (e) {
        console.error('River Timeline: Failed to save data', e);
    }
}

/**
 * Calculate optimal stream layout
 */
export function calculateStreamLayout(
    streams: TopicStream[],
    containerWidth: number,
    cardWidth: number,
    gap: number
): { streams: TopicStream[]; columnCount: number } {
    const columnCount = Math.max(1, Math.floor(containerWidth / (cardWidth + gap)));
    
    // Assign columns to streams, allowing streams to share columns
    const columnHeights = new Array(columnCount).fill(0);
    
    const layoutStreams = streams.map(stream => {
        // Find the column with the smallest height
        const minHeight = Math.min(...columnHeights);
        const column = columnHeights.indexOf(minHeight);
        
        const startY = columnHeights[column];
        const endY = startY + stream.notes.length * 200;
        
        columnHeights[column] = endY + gap;
        
        return {
            ...stream,
            column,
            startY,
            endY
        };
    });
    
    return { streams: layoutStreams, columnCount };
}

/**
 * Create a connection between two notes
 */
export function createConnection(
    sourceId: string,
    targetId: string,
    label?: string,
    color?: string
): Connection {
    return {
        id: generateId(),
        sourceId,
        targetId,
        label,
        color: color || '#888888',
        style: 'solid'
    };
}

/**
 * Create a spatial cluster
 */
export function createCluster(
    noteIds: string[],
    positions: Record<string, CardPosition>,
    label: string,
    color: string
): SpatialCluster {
    // Calculate bounding box
    let minX = Infinity, minY = Infinity;
    let maxX = -Infinity, maxY = -Infinity;
    
    for (const id of noteIds) {
        const pos = positions[id];
        if (pos) {
            minX = Math.min(minX, pos.x);
            minY = Math.min(minY, pos.y);
            maxX = Math.max(maxX, pos.x + 280);
            maxY = Math.max(maxY, pos.y + 160);
        }
    }
    
    const padding = 20;
    
    return {
        id: generateId(),
        label,
        noteIds,
        x: minX - padding,
        y: minY - padding,
        width: maxX - minX + padding * 2,
        height: maxY - minY + padding * 2,
        color
    };
}

/**
 * Debounce function
 */
export function debounce<T extends (...args: any[]) => any>(
    func: T,
    wait: number
): (...args: Parameters<T>) => void {
    let timeout: NodeJS.Timeout | null = null;
    
    return (...args: Parameters<T>) => {
        if (timeout) {
            clearTimeout(timeout);
        }
        timeout = setTimeout(() => func(...args), wait);
    };
}

/**
 * Throttle function
 */
export function throttle<T extends (...args: any[]) => any>(
    func: T,
    limit: number
): (...args: Parameters<T>) => void {
    let inThrottle = false;
    
    return (...args: Parameters<T>) => {
        if (!inThrottle) {
            func(...args);
            inThrottle = true;
            setTimeout(() => { inThrottle = false; }, limit);
        }
    };
}

/**
 * Interpolate between two colors
 */
export function interpolateColor(color1: string, color2: string, factor: number): string {
    const hex2rgb = (hex: string) => {
        const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
        return result ? {
            r: parseInt(result[1], 16),
            g: parseInt(result[2], 16),
            b: parseInt(result[3], 16)
        } : { r: 0, g: 0, b: 0 };
    };
    
    const rgb2hex = (r: number, g: number, b: number) => {
        return '#' + [r, g, b].map(x => {
            const hex = Math.round(x).toString(16);
            return hex.length === 1 ? '0' + hex : hex;
        }).join('');
    };
    
    const c1 = hex2rgb(color1);
    const c2 = hex2rgb(color2);
    
    return rgb2hex(
        c1.r + (c2.r - c1.r) * factor,
        c1.g + (c2.g - c1.g) * factor,
        c1.b + (c2.b - c1.b) * factor
    );
}

