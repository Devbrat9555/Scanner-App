import React, { useState, useEffect, useRef, useCallback } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import Tesseract from 'tesseract.js';
import { get, set } from 'idb-keyval';
import jsPDF from 'jspdf';
import { 
  Upload, FileText, ChevronLeft, ChevronRight, Copy, Check, BookOpen, 
  Sun, Moon, Maximize, Minimize, ZoomIn, ZoomOut, Play, Pause, Bookmark, 
  Volume2, VolumeX, Download, Share2, Printer, Search, Menu, X, Clock,
  Scissors, Loader2, LayoutGrid, Files
} from 'lucide-react';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).toString();

// Snipping Overlay Component
const SnippingOverlay = ({ canvas, onSnipComplete }) => {
  const [isDrawing, setIsDrawing] = useState(false);
  const [start, setStart] = useState({ x: 0, y: 0 });
  const [current, setCurrent] = useState({ x: 0, y: 0 });
  const [box, setBox] = useState(null);

  const getPos = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  return (
    <div 
      style={{ position: 'absolute', inset: 0, cursor: 'crosshair', zIndex: 50 }}
      onMouseDown={(e) => {
        setStart(getPos(e));
        setCurrent(getPos(e));
        setIsDrawing(true);
        setBox(null);
      }}
      onMouseMove={(e) => isDrawing && setCurrent(getPos(e))}
      onMouseUp={(e) => {
        if (!isDrawing) return;
        setIsDrawing(false);
        const pos = getPos(e);
        const left = Math.min(start.x, pos.x);
        const top = Math.min(start.y, pos.y);
        const width = Math.abs(start.x - pos.x);
        const height = Math.abs(start.y - pos.y);
        if (width > 20 && height > 20) {
          const rect = e.currentTarget.getBoundingClientRect();
          const scaleX = canvas.width / rect.width;
          const scaleY = canvas.height / rect.height;
          const scaledBox = { left: left * scaleX, top: top * scaleY, width: width * scaleX, height: height * scaleY };
          setBox({ visual: { left, top, width, height }, internal: scaledBox });
        }
      }}
    >
      <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.1)' }}></div>
      {isDrawing && (
        <div style={{
          position: 'absolute', border: '2px dashed #0078d4', background: 'rgba(0, 120, 212, 0.2)',
          left: Math.min(start.x, current.x), top: Math.min(start.y, current.y),
          width: Math.abs(start.x - current.x), height: Math.abs(start.y - current.y)
        }}></div>
      )}
      {box && !isDrawing && (
        <>
          <div style={{
            position: 'absolute', border: '2px solid #0078d4', background: 'rgba(0, 120, 212, 0.2)',
            left: box.visual.left, top: box.visual.top, width: box.visual.width, height: box.visual.height
          }}></div>
          <button 
            className="btn primary fluent-shadow"
            style={{
              position: 'absolute', left: box.visual.left, top: box.visual.top - 40 > 0 ? box.visual.top - 45 : box.visual.top + box.visual.height + 5,
              padding: '0.5rem 1rem', zIndex: 60
            }}
            onClick={(e) => { e.stopPropagation(); onSnipComplete(canvas, box.internal); setBox(null); }}
          >
            <Scissors size={16}/> Extract Snip
          </button>
        </>
      )}
    </div>
  );
};

// Thumbnail Renderer
const ThumbnailRenderer = ({ pdfDoc, pageNum, onClick, isActive }) => {
  const canvasRef = useRef(null);
  const containerRef = useRef(null);
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setIsVisible(true);
    }, { rootMargin: '200px' });
    if (containerRef.current) observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!isVisible || !canvasRef.current) return;
    let cancelled = false;
    const render = async () => {
      try {
        const page = await pdfDoc.getPage(pageNum);
        const viewport = page.getViewport({ scale: 0.25 }); // Small scale for performance
        const canvas = canvasRef.current;
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        const ctx = canvas.getContext('2d');
        await page.render({ canvasContext: ctx, viewport }).promise;
      } catch (e) {}
    };
    render();
    return () => { cancelled = true; };
  }, [isVisible, pdfDoc, pageNum]);

  return (
    <div 
      id={`thumb-${pageNum}`}
      ref={containerRef}
      className={`thumbnail-item ${isActive ? 'active' : ''}`}
      onClick={() => onClick(pageNum)}
    >
      <canvas ref={canvasRef} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
      <span className="thumb-label">{pageNum}</span>
    </div>
  );
};

// Continuous Page Renderer Component
const PageRenderer = React.memo(({ pdfDoc, pageNum, zoom, onVisible, snippingMode, onSnipComplete, searchQuery }) => {
  const containerRef = useRef(null);
  const canvasRef = useRef(null);
  const [isVisible, setIsVisible] = useState(false);
  const [textItems, setTextItems] = useState([]);
  const [pageDim, setPageDim] = useState({ width: 800 * zoom, height: 1100 * zoom });
  const [isRendered, setIsRendered] = useState(false);

  // Pre-calculate dimensions
  useEffect(() => {
    pdfDoc.getPage(pageNum).then(page => {
      const viewport = page.getViewport({ scale: zoom });
      setPageDim({ width: viewport.width, height: viewport.height });
    });
  }, [pdfDoc, pageNum, zoom]);

  // Lazy Loading Observer
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setIsVisible(true);
        if (entry.intersectionRatio > 0.5) onVisible(pageNum);
      }
    }, { rootMargin: '800px', threshold: [0, 0.5] });
    if (containerRef.current) observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, [pageNum, onVisible]);

  // Render Canvas and Text
  useEffect(() => {
    if (!isVisible) return;
    let cancelled = false;
    
    const render = async () => {
      try {
        const page = await pdfDoc.getPage(pageNum);
        const viewport = page.getViewport({ scale: zoom });
        const canvas = canvasRef.current;
        if (!canvas) return;
        
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        const ctx = canvas.getContext('2d');
        
        await page.render({ canvasContext: ctx, viewport }).promise;
        
        const content = await page.getTextContent();
        const items = content.items.map(item => {
           const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
           const h = Math.abs((item.height || item.transform[3] || 10) * zoom);
           const w = Math.abs((item.width || 10) * zoom);
           return { str: item.str, left: x, top: y - h, width: w, height: h * 1.2 };
        }).filter(item => !isNaN(item.left) && !isNaN(item.top));
        
        if (!cancelled) {
           setTextItems(items);
           setIsRendered(true);
        }
      } catch (err) {
        if (err.name !== 'RenderingCancelledException') console.error(err);
      }
    };
    
    // Re-render when zoom changes
    setIsRendered(false);
    render();
    return () => { cancelled = true; };
  }, [isVisible, pdfDoc, pageNum, zoom]);

  return (
    <div 
      ref={containerRef} 
      className="page-container fluent-shadow" 
      id={`page-${pageNum}`}
      style={{ width: pageDim.width, height: pageDim.height }}
    >
      <canvas ref={canvasRef} style={{ width: '100%', height: '100%', display: 'block' }} />
      
      {!snippingMode && isRendered && (
        <div className="text-layer" style={{ position: 'absolute', inset: 0, overflow: 'hidden' }}>
          {textItems.map((item, i) => {
            const isHighlighted = searchQuery && item.str.toLowerCase().includes(searchQuery.toLowerCase());
            return (
              <span key={i} style={{
                position: 'absolute', left: item.left, top: item.top, width: item.width, height: item.height,
                fontSize: `${item.height * 0.8}px`, color: isHighlighted ? 'rgba(255, 255, 0, 0.4)' : 'transparent',
                backgroundColor: isHighlighted ? 'rgba(255, 255, 0, 0.4)' : 'transparent',
                userSelect: 'text', whiteSpace: 'pre', cursor: 'text'
              }}>
                {item.str}
              </span>
            );
          })}
        </div>
      )}

      {snippingMode && isRendered && (
        <SnippingOverlay canvas={canvasRef.current} onSnipComplete={onSnipComplete} />
      )}
    </div>
  );
});

function App() {
  const [pdfDoc, setPdfDoc] = useState(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  
  const [theme, setTheme] = useState('dark');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [zoom, setZoom] = useState(1.2);
  const [isDragging, setIsDragging] = useState(false);
  const [bookmarks, setBookmarks] = useState([]);
  const [recentFiles, setRecentFiles] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [fileMetadata, setFileMetadata] = useState(null);
  
  const [showSidebar, setShowSidebar] = useState(true);
  const [sidebarTab, setSidebarTab] = useState('thumbnails'); // thumbnails, bookmarks, recent
  
  const [snippingMode, setSnippingMode] = useState(false);
  const [isExtracting, setIsExtracting] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isCopied, setIsCopied] = useState(false);
  const [showCopyRangeModal, setShowCopyRangeModal] = useState(false);
  const [copyStartPage, setCopyStartPage] = useState(1);
  const [copyEndPage, setCopyEndPage] = useState(1);
  const [isCopyingRange, setIsCopyingRange] = useState(false);
  const [useOCR, setUseOCR] = useState(false);
  const [ocrProgress, setOcrProgress] = useState('');

  const [isAutoCopying, setIsAutoCopying] = useState(false);
  const [autoCopyProgress, setAutoCopyProgress] = useState('');
  const [useAIForAutoCopy, setUseAIForAutoCopy] = useState(false);
  const autoCopyInputRef = useRef(null);

  const fileInputRef = useRef(null);
  const appContainerRef = useRef(null);
  const viewportRef = useRef(null);
  const utteranceRef = useRef(null);

  useEffect(() => {
    setRecentFiles(JSON.parse(localStorage.getItem('suno_recents') || '[]'));
    setTheme(localStorage.getItem('suno_theme') || 'dark');
    
    // Restore from IndexedDB
    const restorePDF = async () => {
      const savedData = await get('suno_saved_pdf_data');
      const savedMeta = await get('suno_saved_pdf_meta');
      if (savedData && savedMeta) {
        try {
          await loadPDFFromArrayBuffer(savedData, savedMeta.name, savedMeta.size);
        } catch(e) {
          console.error("Failed to restore PDF", e);
        }
      }
    };
    restorePDF();
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('suno_theme', theme);
  }, [theme]);

  // Auto-scroll the sidebar thumbnails to keep the active page in view
  useEffect(() => {
    if (showSidebar && sidebarTab === 'thumbnails') {
      const activeThumb = document.getElementById(`thumb-${currentPage}`);
      if (activeThumb) {
        activeThumb.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }
  }, [currentPage, showSidebar, sidebarTab]);

  const loadPDFFromArrayBuffer = async (arrayBuffer, name, size) => {
    const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
    const pdf = await loadingTask.promise;
    setPdfDoc(pdf);
    setNumPages(pdf.numPages);
    setCurrentPage(1);
    setFileMetadata({ name: name, size: (size / 1024 / 1024).toFixed(2) + ' MB' });
    
    const newRecents = [{ name: name, date: new Date().toLocaleDateString() }, ...recentFiles.filter(r => r.name !== name)].slice(0, 5);
    setRecentFiles(newRecents);
    localStorage.setItem('suno_recents', JSON.stringify(newRecents));
  };

  const loadPDF = async (file) => {
    if (file && file.type === 'application/pdf') {
      const arrayBuffer = await file.arrayBuffer();
      try {
        await loadPDFFromArrayBuffer(arrayBuffer, file.name, file.size);
        // Save to IndexedDB
        await set('suno_saved_pdf_data', arrayBuffer);
        await set('suno_saved_pdf_meta', { name: file.name, size: file.size });
      } catch (error) { alert('Failed to load PDF.'); }
    } else { alert('Please upload a valid PDF file.'); }
  };

  const onDrop = (e) => { e.preventDefault(); setIsDragging(false); if (e.dataTransfer.files[0]) loadPDF(e.dataTransfer.files[0]); };
  const onFileChange = (e) => loadPDF(e.target.files[0]);

  const onAutoCopyFileChange = async (e) => {
    const file = e.target.files[0];
    if (file && file.type === 'application/pdf') {
      setIsAutoCopying(true);
      setAutoCopyProgress('Reading PDF...');
      
      // Anti-throttling Hack: Prevent browser from pausing this tab when minimized
      let wakeLock = null;
      let audioCtx = null;
      try {
        if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen');
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        gain.gain.value = 0; // completely silent
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start();
      } catch (err) {
        console.warn('Anti-throttle initialization failed:', err);
      }

      try {
        const arrayBuffer = await file.arrayBuffer();
        const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
        const pdf = await loadingTask.promise;
        const total = pdf.numPages;
        
        let fullText = '';
        let worker = null;

        if (useAIForAutoCopy) {
          setAutoCopyProgress('Initializing AI Engine...');
          worker = await Tesseract.createWorker('eng');
        }

        for (let i = 1; i <= total; i++) {
          setAutoCopyProgress(`Extracting page ${i} of ${total}... ${useAIForAutoCopy ? '(AI Scan takes time)' : ''}`);
          const page = await pdf.getPage(i);
          
          if (useAIForAutoCopy) {
            const viewport = page.getViewport({ scale: 1.5 });
            const canvas = document.createElement('canvas');
            canvas.width = viewport.width;
            canvas.height = viewport.height;
            const ctx = canvas.getContext('2d');
            await page.render({ canvasContext: ctx, viewport }).promise;
            
            const { data } = await worker.recognize(canvas);
            fullText += data.text + '\n\n';
          } else {
            const content = await page.getTextContent();
            
            const items = content.items.filter(item => item.str.trim() || item.hasEOL);
            items.sort((a, b) => {
              const yA = a.transform[5];
              const yB = b.transform[5];
              if (Math.abs(yA - yB) > 5) return yB - yA;
              return a.transform[4] - b.transform[4];
            });
      
            let pageText = '';
            let lastY = null;
            let lastX = null;
      
            for (let item of items) {
              const x = item.transform[4];
              const y = item.transform[5];
              if (lastY !== null && Math.abs(lastY - y) > 5) {
                pageText += '\n';
                lastX = 0; 
              }
              if (lastX !== null) {
                const gap = x - lastX;
                if (gap > 5) {
                  const numSpaces = Math.max(1, Math.floor(gap / 5));
                  pageText += ' '.repeat(numSpaces);
                }
              } else if (x > 30) {
                const numSpaces = Math.floor(x / 5);
                pageText += ' '.repeat(numSpaces);
              }
              pageText += item.str;
              lastY = y;
              lastX = x + item.width;
            }
            fullText += pageText + '\n\n';
          }
        }
        
        if (worker) {
          await worker.terminate();
        }
        
        setAutoCopyProgress('Generating new PDF...');
        
        const doc = new jsPDF();
        const margin = 10;
        const pageHeight = doc.internal.pageSize.height;
        const maxLineWidth = doc.internal.pageSize.width - margin * 2;
        
        doc.setFontSize(10);
        const splitText = doc.splitTextToSize(fullText, maxLineWidth);
        
        let cursorY = margin;
        for (let i = 0; i < splitText.length; i++) {
          if (cursorY > pageHeight - margin) {
            doc.addPage();
            cursorY = margin;
          }
          doc.text(splitText[i], margin, cursorY);
          cursorY += 5;
        }
        
        doc.save(`Copied_${file.name}`);
        alert('PDF cloned and downloaded successfully!');
      } catch (error) {
        console.error(error);
        alert('Failed to clone PDF.');
      }
      
      // Cleanup anti-throttle
      if (wakeLock) wakeLock.release().catch(()=>{});
      if (audioCtx) audioCtx.close().catch(()=>{});

      setIsAutoCopying(false);
      setAutoCopyProgress('');
      e.target.value = null;
    } else {
      alert('Please upload a valid PDF file.');
    }
  };

  const handleSnipComplete = async (canvas, box) => {
    setIsExtracting(true);
    setSnippingMode(false);
    try {
      const cWidth = canvas.width;
      const cHeight = canvas.height;
      const left = Math.max(0, Math.min(box.left, cWidth - 1));
      const top = Math.max(0, Math.min(box.top, cHeight - 1));
      const width = Math.min(box.width, cWidth - left);
      const height = Math.min(box.height, cHeight - top);

      const worker = await Tesseract.createWorker('eng');
      const { data } = await worker.recognize(canvas, { rectangle: { left, top, width, height } });
      await worker.terminate();

      if (data.text.trim()) {
        await navigator.clipboard.writeText(data.text);
        alert('Text Copied:\n' + data.text.substring(0, 100) + '...');
      } else {
        alert('No text found in snip.');
      }
    } catch (err) { console.error(err); alert('Failed to extract snip.'); }
    setIsExtracting(false);
  };

  const scrollToPage = (pageNum) => {
    const el = document.getElementById(`page-${pageNum}`);
    if (el) el.scrollIntoView({ behavior: 'smooth' });
    setCurrentPage(pageNum);
  };

  const handleVisiblePage = useCallback((pageNum) => {
    setCurrentPage(pageNum);
  }, []);

  const toggleBookmark = () => {
    if (bookmarks.includes(currentPage)) setBookmarks(bookmarks.filter(b => b !== currentPage));
    else setBookmarks([...bookmarks, currentPage].sort((a,b)=>a-b));
  };

  // --- Restored Productivity Tools ---
  const getPageText = async (pageNum) => {
    try {
      const page = await pdfDoc.getPage(pageNum);
      const content = await page.getTextContent();
      
      const items = content.items.filter(i => i.str.trim() || i.hasEOL);
      
      // Sort items by Y (descending, PDF origin is bottom-left)
      // If Y is within 5 units, consider it same line and sort by X (ascending)
      items.sort((a, b) => {
        const yA = a.transform[5];
        const yB = b.transform[5];
        if (Math.abs(yA - yB) > 5) return yB - yA;
        return a.transform[4] - b.transform[4];
      });

      let text = '';
      let lastY = null;
      let lastX = null;

      for (let item of items) {
        const x = item.transform[4];
        const y = item.transform[5];
        
        if (lastY !== null && Math.abs(lastY - y) > 5) {
          text += '\n';
          lastX = 0; 
        }

        if (lastX !== null) {
          const gap = x - lastX;
          if (gap > 5) {
            const numSpaces = Math.max(1, Math.floor(gap / 5)); // assume space is ~5 units
            text += ' '.repeat(numSpaces);
          }
        } else if (x > 30) {
          // Initial line indentation
          const numSpaces = Math.floor(x / 5);
          text += ' '.repeat(numSpaces);
        }

        text += item.str;
        lastY = y;
        lastX = x + item.width;
      }
      return text;
    } catch (e) { return ''; }
  };

  const handleCopyCurrentPage = async () => {
    setIsExtracting(true);
    let text = await getPageText(currentPage);
    if (text.trim().length < 150) {
      // Fallback to OCR if empty or suspiciously short (likely just a watermark)
      try {
        const page = await pdfDoc.getPage(currentPage);
        const viewport = page.getViewport({ scale: 1.5 });
        const canvas = document.createElement('canvas');
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        const ctx = canvas.getContext('2d');
        await page.render({ canvasContext: ctx, viewport }).promise;

        const worker = await Tesseract.createWorker('eng');
        const { data } = await worker.recognize(canvas);
        await worker.terminate();
        text = data.text;
      } catch (e) {
        console.error(e);
      }
    }

    setIsExtracting(false);
    if (text.trim()) {
      await navigator.clipboard.writeText(text);
      setIsCopied(true);
      setTimeout(() => setIsCopied(false), 2000);
    } else {
      alert('No text found even after AI scan.');
    }
  };

  const handleCopyRange = async () => {
    if (copyStartPage < 1 || copyEndPage > numPages || copyStartPage > copyEndPage) {
      alert("Invalid page range");
      return;
    }
    setIsCopyingRange(true);
    let fullText = '';
    let worker = null;
    
    for (let i = copyStartPage; i <= copyEndPage; i++) {
      setOcrProgress(`Processing Page ${i} of ${copyEndPage}...`);
      let text = await getPageText(i);
      
      if (useOCR || text.trim().length < 150) {
        try {
          if (!worker) {
            // Initialize worker only once to save massive load time
            worker = await Tesseract.createWorker('eng');
          }
          const page = await pdfDoc.getPage(i);
          const viewport = page.getViewport({ scale: 1.0 }); // Lower scale for faster OCR
          const canvas = document.createElement('canvas');
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          const ctx = canvas.getContext('2d');
          await page.render({ canvasContext: ctx, viewport }).promise;

          const { data } = await worker.recognize(canvas);
          text = data.text;
        } catch(e) {
          console.error(e);
        }
      }
      
      fullText += `--- Page ${i} ---\n${text}\n\n`;
    }
    
    if (worker) {
      await worker.terminate();
    }
    
    setOcrProgress('');
    if (fullText.trim()) {
      await navigator.clipboard.writeText(fullText);
      alert(`Copied pages ${copyStartPage} to ${copyEndPage} to clipboard!`);
      setShowCopyRangeModal(false);
    } else {
      alert('No text found in the specified range.');
    }
    setIsCopyingRange(false);
  };

  const handleDownload = async () => {
    const text = await getPageText(currentPage);
    const blob = new Blob([text], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Page_${currentPage}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handlePrint = async () => {
    const text = await getPageText(currentPage);
    const printWindow = window.open('', '_blank');
    printWindow.document.write(`<html><body><pre style="white-space: pre-wrap; font-family: sans-serif;">${text}</pre></body></html>`);
    printWindow.document.close();
    printWindow.print();
  };

  const toggleSpeech = async () => {
    if (isSpeaking) {
      window.speechSynthesis.cancel();
      setIsSpeaking(false);
    } else {
      const text = await getPageText(currentPage);
      if (!text.trim()) return;
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utteranceRef.current = utterance;
      utterance.onend = () => setIsSpeaking(false);
      utterance.onerror = () => setIsSpeaking(false);
      window.speechSynthesis.speak(utterance);
      setIsSpeaking(true);
    }
  };

  const pagesArray = Array.from({ length: numPages }, (_, i) => i + 1);

  return (
    <div className="app-container" ref={appContainerRef} onDragOver={e => {e.preventDefault(); setIsDragging(true)}} onDragLeave={()=>setIsDragging(false)} onDrop={onDrop}>
      <div className="fluent-bg"></div>

      {isDragging && (
        <div className="drag-overlay fluent-glass">
          <Upload size={64} className="animate-bounce" />
          <h2>Drop your PDF here</h2>
        </div>
      )}

      {/* Fluent Ribbon Header */}
      <header className="top-navbar fluent-ribbon">
        <div className="nav-left">
          <button className="icon-btn" onClick={() => setShowSidebar(!showSidebar)}><Menu size={20} /></button>
          <div className="brand">
            <BookOpen size={20} className="text-accent" />
            <h1 style={{fontSize:'1rem', fontWeight:600}}>SunoReader Enterprise</h1>
          </div>
        </div>

        {pdfDoc && (
          <div className="nav-center">
            <div className="search-box fluent-input" style={{ width: '180px' }}>
              <Search size={16} />
              <input type="text" placeholder="Highlight text..." value={searchQuery} onChange={e => setSearchQuery(e.target.value)} />
            </div>
            
            <div className="divider-vertical"></div>
            
            <button className={`icon-btn ${snippingMode ? 'active' : ''}`} onClick={() => setSnippingMode(!snippingMode)} title="Snipping Tool">
              <Scissors size={18} /> <span className="text-xs">Snip</span>
            </button>
            
            <div className="divider-vertical"></div>

            <button className={`icon-btn ${isCopied ? 'text-accent' : ''}`} onClick={handleCopyCurrentPage} title="Copy Current Page">
              {isCopied ? <Check size={18} /> : <Copy size={18} />}
            </button>
            <button className="icon-btn" onClick={() => {
              setCopyStartPage(currentPage);
              setCopyEndPage(Math.min(currentPage + 19, numPages));
              setShowCopyRangeModal(true);
            }} title="Copy Page Range">
              <Files size={18} />
            </button>
            <button className={`icon-btn ${isSpeaking ? 'active' : ''}`} onClick={toggleSpeech} title="Read Aloud"><Volume2 size={18}/></button>
            <button className="icon-btn" onClick={handleDownload} title="Download Text"><Download size={18}/></button>
            <button className="icon-btn" onClick={handlePrint} title="Print"><Printer size={18}/></button>
          </div>
        )}

        <div className="nav-right">
          <button className="icon-btn" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}><Sun size={18} /></button>
          <button className="icon-btn" onClick={() => {
            if(!document.fullscreenElement) { appContainerRef.current.requestFullscreen(); setIsFullscreen(true); }
            else { document.exitFullscreen(); setIsFullscreen(false); }
          }}><Maximize size={18} /></button>
        </div>
      </header>

      <div className="main-layout">
        {/* Fluent Sidebar */}
        {showSidebar && pdfDoc && (
          <aside className="fluent-sidebar">
            <div className="sidebar-tabs">
              <button className={sidebarTab === 'thumbnails' ? 'active' : ''} onClick={()=>setSidebarTab('thumbnails')}><LayoutGrid size={16}/></button>
              <button className={sidebarTab === 'bookmarks' ? 'active' : ''} onClick={()=>setSidebarTab('bookmarks')}><Bookmark size={16}/></button>
              <button className={sidebarTab === 'recent' ? 'active' : ''} onClick={()=>setSidebarTab('recent')}><Clock size={16}/></button>
            </div>
            
            <div className="sidebar-content">
              {sidebarTab === 'thumbnails' && (
                <div className="thumbnails-list">
                  {pagesArray.map(pageNum => (
                    <ThumbnailRenderer 
                      key={pageNum} 
                      pdfDoc={pdfDoc} 
                      pageNum={pageNum} 
                      isActive={currentPage === pageNum} 
                      onClick={scrollToPage} 
                    />
                  ))}
                </div>
              )}
              {sidebarTab === 'bookmarks' && (
                <ul className="bookmark-list">
                  {bookmarks.map(b => <li key={b} onClick={() => scrollToPage(b)}>Page {b}</li>)}
                </ul>
              )}
              {sidebarTab === 'recent' && (
                <ul className="recent-list">
                  {recentFiles.map((f, i) => <li key={i}><span className="truncate">{f.name}</span></li>)}
                </ul>
              )}
            </div>
          </aside>
        )}

        <main className="content-area">
          {!pdfDoc ? (
            <div className="upload-view fade-in" style={{ display: 'flex', gap: '2rem', flexWrap: 'wrap', justifyContent: 'center' }}>
              <div className="upload-card fluent-glass fluent-shadow">
                <Upload className="upload-icon" size={48} />
                <h2 style={{marginTop:'1rem'}}>Open a Document</h2>
                <p className="text-muted">Standard PDF Reader</p>
                <input type="file" accept="application/pdf" onChange={onFileChange} ref={fileInputRef} hidden />
                <button className="btn primary fluent-button" style={{marginTop:'2rem'}} onClick={() => fileInputRef.current.click()}>
                  Browse Files
                </button>
              </div>

              <div className="upload-card fluent-glass fluent-shadow">
                <Files className="upload-icon text-accent" size={48} />
                <h2 style={{marginTop:'1rem'}}>Auto-Copy & Export</h2>
                <p className="text-muted">Extracts all text into a new PDF</p>
                <div style={{marginTop: '1rem', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem'}}>
                  <input type="checkbox" id="aiCopy" checked={useAIForAutoCopy} onChange={e => setUseAIForAutoCopy(e.target.checked)} />
                  <label htmlFor="aiCopy" style={{fontSize:'0.875rem'}}>Use AI Scan (For Scanned Books)</label>
                </div>
                <input type="file" accept="application/pdf" onChange={onAutoCopyFileChange} ref={autoCopyInputRef} hidden />
                <button className="btn fluent-button" style={{marginTop:'1rem', borderColor: 'var(--accent)', color: 'var(--accent)'}} onClick={() => autoCopyInputRef.current.click()} disabled={isAutoCopying}>
                  {isAutoCopying ? <><Loader2 size={16} className="animate-spin" style={{display: 'inline-block'}} /> {autoCopyProgress}</> : 'Select PDF to Clone'}
                </button>
              </div>
            </div>
          ) : (
            <div className="fluent-viewport" ref={viewportRef}>
              {isExtracting && (
                <div className="extracting-toast fluent-glass fluent-shadow">
                  <Loader2 className="animate-spin" size={20} /> Extracting AI Text...
                </div>
              )}
              
              <div className="pages-stack">
                {pagesArray.map(pageNum => (
                  <PageRenderer 
                    key={pageNum} 
                    pdfDoc={pdfDoc} 
                    pageNum={pageNum} 
                    zoom={zoom} 
                    onVisible={handleVisiblePage}
                    snippingMode={snippingMode}
                    onSnipComplete={handleSnipComplete}
                    searchQuery={searchQuery}
                  />
                ))}
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Fluent Bottom Status Bar */}
      {pdfDoc && (
        <footer className="fluent-statusbar">
          <div className="status-left">
            <span>Page {currentPage} of {numPages}</span>
            <div className="divider-vertical"></div>
            <span>{fileMetadata?.name}</span>
          </div>
          <div className="status-center">
            <button className="icon-btn small" onClick={() => scrollToPage(Math.max(currentPage - 1, 1))}><ChevronLeft size={16}/></button>
            <div className="progress-track" onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const pct = (e.clientX - rect.left) / rect.width;
              scrollToPage(Math.max(1, Math.ceil(pct * numPages)));
            }}>
              <div className="progress-fill" style={{width: `${(currentPage/numPages)*100}%`}}></div>
            </div>
            <button className="icon-btn small" onClick={() => scrollToPage(Math.min(currentPage + 1, numPages))}><ChevronRight size={16}/></button>
          </div>
          <div className="status-right">
            <button className={`icon-btn small ${bookmarks.includes(currentPage) ? 'text-accent' : ''}`} onClick={toggleBookmark}>
              <Bookmark size={16} fill={bookmarks.includes(currentPage) ? "currentColor" : "none"}/>
            </button>
            <div className="divider-vertical"></div>
            <button className="icon-btn small" onClick={() => setZoom(z => Math.max(z - 0.2, 0.5))}><ZoomOut size={16}/></button>
            <span style={{width:'40px', textAlign:'center'}}>{Math.round(zoom * 100)}%</span>
            <button className="icon-btn small" onClick={() => setZoom(z => Math.min(z + 0.2, 3.0))}><ZoomIn size={16}/></button>
          </div>
        </footer>
      )}
      {/* Copy Range Modal */}
      {showCopyRangeModal && (
        <div style={{position:'absolute', inset:0, background:'rgba(0,0,0,0.5)', zIndex:200, display:'flex', alignItems:'center', justifyContent:'center'}}>
          <div className="fluent-glass fluent-shadow" style={{background: 'var(--bg-secondary)', padding: '2rem', borderRadius: '8px', minWidth: '320px', border: '1px solid var(--border-color)'}}>
            <h3 style={{marginBottom: '1.5rem', fontSize:'1.2rem', fontWeight:600}}>Copy Page Range</h3>
            <div style={{display:'flex', gap:'1rem', marginBottom: '1.5rem'}}>
              <div style={{flex:1}}>
                <label style={{display:'block', marginBottom:'0.5rem', fontSize:'0.875rem', color:'var(--text-secondary)'}}>Start Page</label>
                <input type="number" min="1" max={numPages} value={copyStartPage} onChange={e => setCopyStartPage(Number(e.target.value))} style={{width:'100%', padding:'0.5rem', background:'var(--bg-primary)', color:'var(--text-primary)', border:'1px solid var(--border-color)', borderRadius:'4px', outline:'none'}} />
              </div>
              <div style={{flex:1}}>
                <label style={{display:'block', marginBottom:'0.5rem', fontSize:'0.875rem', color:'var(--text-secondary)'}}>End Page</label>
                <input type="number" min="1" max={numPages} value={copyEndPage} onChange={e => setCopyEndPage(Number(e.target.value))} style={{width:'100%', padding:'0.5rem', background:'var(--bg-primary)', color:'var(--text-primary)', border:'1px solid var(--border-color)', borderRadius:'4px', outline:'none'}} />
              </div>
            </div>
            
            <div style={{marginBottom:'1.5rem', display:'flex', alignItems:'center', gap:'0.5rem'}}>
              <input type="checkbox" id="ocrCheck" checked={useOCR} onChange={e => setUseOCR(e.target.checked)} />
              <label htmlFor="ocrCheck" style={{fontSize:'0.875rem', color:'var(--text-secondary)'}}>Force AI Scan (Slower, for scanned books)</label>
            </div>

            {ocrProgress && <div style={{marginBottom:'1rem', fontSize:'0.875rem', color:'var(--accent)'}}>{ocrProgress}</div>}

            <div style={{display:'flex', justifyContent:'flex-end', gap:'0.75rem'}}>
              <button className="btn" style={{background:'transparent'}} onClick={() => setShowCopyRangeModal(false)}>Cancel</button>
              <button className="btn primary" onClick={handleCopyRange} disabled={isCopyingRange}>
                {isCopyingRange ? <><Loader2 size={16} className="animate-spin" /> Scanning...</> : 'Copy Pages'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
