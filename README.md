# 🌊 River Timeline

A flowing, visual interface for reviewing and organizing notes in Obsidian. Notes are displayed as cards flowing down the screen in parallel topic streams, creating a river-like visualization of your knowledge.

![River Timeline Preview](https://via.placeholder.com/800x400?text=River+Timeline+Preview)

## ✨ Features

### Core View
- **Visual Timeline Canvas**: Notes displayed as cards in a vertical, flowing timeline
- **Topic Streams**: Notes auto-cluster into parallel streams based on tags, folders, links, or semantic similarity
- **Smart Layout**: When one topic stream ends, another begins in that vertical space with smooth transitions
- **Beautiful Aesthetics**: River-like visual metaphor with flowing animations, soft shadows, and optional parchment texture

### Note Cards
Each note renders as an elegant card showing:
- **Note title** with topic emoji icon
- **Preview text** (~50 words or YAML description)
- **Tags** with hover effects
- **Modification date** with human-readable formatting

**Different note types render differently:**
- 📝 **Regular notes**: Title + content preview
- 🔗 **URL notes**: Domain badge + captured summary (when `url:` is in frontmatter)
- 🖼️ **Image notes**: Thumbnail + preview
- 🎨 **Canvas files**: Mini-preview with node count

Cards are **collapsible/expandable** inline and clicking opens the note in a new pane.

### Organization Features
- **Drag & Drop**: Cards can be dragged and rearranged spatially on the canvas
- **Connection Lines**: Draw connection lines between cards to visualize relationships
- **Spatial Clusters**: Drag multiple cards together to create labeled hub/clusters
- **Color Coding**: Topics are color-coded by tag or folder with auto-assigned emoji icons
- **Positions Saved**: All spatial arrangements saved to `.river-timeline.json`

### Weekly Review Mode
- **"This Week" Filter**: One-click filter to show only notes created/modified in the last 7 days
- **Review Mode**: Adds quick action buttons on each card:
  - 📦 Archive (move to archive folder)
  - ⭐ Star/Favorite
  - 📖 Add to Reading List
  - ✅ Mark as Reviewed
  - 📁 Move to Folder

### Filtering & Sorting
- **Search**: Full-text search across titles and content
- **Folder Filter**: Filter by one or multiple folders
- **Tag Filter**: Filter by one or multiple tags
- **Date Range**: Today, Last 7 days, Last 30 days, Last 90 days
- **Sort Options**: Modified date, Created date, or Title (ascending/descending)
- **Clustering Method**: Switch between tags, folders, links, or semantic similarity

## 🚀 Installation

### From Community Plugins
1. Open Obsidian Settings → Community Plugins
2. Search for "River Timeline"
3. Click Install, then Enable

### Manual Installation
1. Download the latest release from GitHub
2. Extract the zip file to your vault's `.obsidian/plugins/` folder
3. Reload Obsidian
4. Enable "River Timeline" in Settings → Community Plugins

### Build from Source
```bash
# Clone the repository
git clone https://github.com/keltan/river-timeline

# Navigate to plugin folder
cd river-timeline

# Install dependencies
npm install

# Build the plugin
npm run build
```

## 📖 Usage

### Opening the Timeline
1. **Ribbon Icon**: Click the 🌊 waves icon in the left sidebar
2. **Command Palette**: Use `Ctrl/Cmd + P` and search for:
   - "Open River Timeline"
   - "Open River Timeline - This Week"
   - "Open River Timeline - Review Mode"

### Navigating
- **Scroll**: Use mouse wheel or trackpad to scroll through the timeline
- **Click**: Click any card to open that note
- **Ctrl/Cmd + Click**: Multi-select cards
- **Right-Click**: Context menu with additional options

### Organizing
- **Drag Cards**: Click and drag to reposition cards spatially
- **Draw Connections**: Click "🔗 Connect" button, then click two cards to connect them
- **Create Clusters**: Select multiple cards (Ctrl/Cmd + Click) then press `Ctrl/Cmd + G`
- **Edit Cluster Labels**: Double-click cluster label to rename

### Keyboard Shortcuts
| Shortcut | Action |
|----------|--------|
| `Ctrl/Cmd + Click` | Multi-select cards |
| `Ctrl/Cmd + G` | Create cluster from selected |
| `Delete` | Remove selected connections |
| `Escape` | Deselect all / Cancel connection |

## ⚙️ Settings

### Display
- **Card Size**: Compact, Normal, or Large
- **Animation Speed**: Slow, Medium, or Fast
- **Preview Length**: Number of words shown (20-100)
- **Parchment Texture**: Enable/disable paper-like background
- **Smooth Scrolling**: Enable/disable scroll animations

### Clustering
- **Default Method**: Tags, Folders, Links, or Semantic Similarity

### Frontmatter
- **Display Fields**: Which frontmatter fields to show on cards
- **Reviewed Key**: Frontmatter key for tracking reviewed notes
- **Save to Frontmatter**: Option to store positions in note frontmatter

### Review Mode
- **Reading List Path**: Note where reading list items are added
- **Archive Folder**: Folder where archived notes are moved

### Performance
- **Max Notes**: Limit notes loaded for large vaults (100-2000)

### Custom Colors & Emojis
- Set custom colors for specific tags and folders
- Assign custom emojis for topic streams

## 🎨 Theming

River Timeline respects Obsidian's theme settings:
- **Light/Dark Mode**: Automatically adapts to your theme
- **Accent Colors**: Uses your configured accent color
- **CSS Variables**: Fully customizable via CSS snippets

### Custom CSS Variables
```css
.river-timeline-container {
    --river-shadow-soft: 0 4px 20px rgba(0, 0, 0, 0.08);
    --river-shadow-lifted: 0 8px 32px rgba(0, 0, 0, 0.12);
    --river-transition-medium: 300ms;
    --river-ease-smooth: cubic-bezier(0.4, 0, 0.2, 1);
}
```

## 📁 Data Storage

River Timeline stores its data in `.river-timeline.json` in your vault root:
```json
{
    "positions": { "note-path": { "x": 100, "y": 200, ... } },
    "connections": [ { "sourceId": "...", "targetId": "...", ... } ],
    "clusters": [ { "label": "My Cluster", "noteIds": [...], ... } ],
    "lastUpdated": 1699500000000
}
```

This file is vault-local and can be synced across devices.

## 🤝 Contributing

Contributions are welcome! Please:
1. Fork the repository
2. Create a feature branch
3. Submit a pull request

## 📝 License

MIT License - see LICENSE file for details.

## 🙏 Credits

- Built with [Obsidian Plugin API](https://docs.obsidian.md/Plugins/Getting+started/Build+a+plugin)
- Icons from [Lucide](https://lucide.dev/)
- Inspired by flow-based note-taking and knowledge gardens

---

Made with 🌊 by keltan
