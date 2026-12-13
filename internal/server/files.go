package server

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"time"

	"github.com/dev1antdev/remuda/internal/auth"
	"github.com/dev1antdev/remuda/internal/filetree"
	"github.com/dev1antdev/remuda/internal/machines"
	"github.com/dev1antdev/remuda/internal/rpath"
	"github.com/dev1antdev/remuda/internal/viewer"
)

// Files the agent wrote: resolved, served, diffed, uploaded.

// errViewerOutside refuses a viewer a file beyond what its link reaches.
var errViewerOutside = errors.New("this link is for viewing only: the file is outside the workspaces")

// viewerMay says a viewer may read the path: within its reach, and in no folder a remuda serves from. On a remote
// machine the path is resolved there first, so a link in the repository cannot reach outside it.
func viewerMay(mc *machines.Machine, reach viewer.Reach, path string) bool {
	if !mc.Local() {
		real, err := mc.RealPath(path)
		if err != nil {
			return false
		}
		path = real
	}
	return reach.Allows(path) && !mc.InStateDir(path)
}

// viewerReachOn is what a viewer may read on a machine, by the watcher's last snapshot, and whether the request is a
// viewer's at all.
func (s *Server) viewerReachOn(ctx context.Context, mc *machines.Machine) (viewer.Reach, bool) {
	if !auth.IsViewer(ctx) {
		return viewer.Reach{}, false
	}
	return s.viewerReach(mc), true
}

// viewerReach is what a viewer may read on a machine, by the watcher's last snapshot.
func (s *Server) viewerReach(mc *machines.Machine) viewer.Reach {
	var dirs []string
	if s.Watch != nil {
		if snap, _ := s.Watch.Snapshot(mc.ID()); snap != nil {
			dirs = s.foldersBut(mc.ID(), snap, s.viewerOwn)
		}
	}
	return viewer.Of(dirs, mc.Home(), mc.StateDir(), mc.Paths(), mc.Local())
}

func (s *Server) fileRoutes(api *http.ServeMux) {
	api.HandleFunc("GET /api/fs/stat", s.handleFsStat)
	api.HandleFunc("GET /api/fs/dirs", s.handleFsDirs)
	api.HandleFunc("GET /api/fs/tree", s.handleFsTree)
	api.HandleFunc("POST /api/fs/trees", s.handleFsTrees)
	api.HandleFunc("GET /api/fs/file", s.handleFsFile)
	api.HandleFunc("GET /api/fs/diff", s.handleFsDiff)
	api.HandleFunc("POST /api/fs/upload", s.handleFsUpload)
}

// handleFsStat resolves a path the agent printed (absolute, ~/, or relative to the pane's folder — to dir when there is no pane) and says what kind of file it is.
func (s *Server) handleFsStat(w http.ResponseWriter, r *http.Request) {
	mc, err := s.machineFor(r, "")
	if err != nil {
		httpErr(w, 404, err)
		return
	}
	cwd := ""
	if paneID := r.URL.Query().Get("pane"); paneID != "" {
		if pane, err := s.findPane(mc, paneID); err == nil {
			cwd = pane.Dir()
		}
	}
	if cwd == "" {
		cwd = r.URL.Query().Get("dir")
	}
	raw := r.URL.Query().Get("path")
	if reach, isViewer := s.viewerReachOn(r.Context(), mc); isViewer {
		// the file named and no other: the search for a name that misses would look through what a viewer may not read
		path := mc.EffectivePath(cwd, raw)
		if path == "" {
			httpErr(w, 400, fmt.Errorf("path required"))
			return
		}
		if cwd != "" && !viewerMay(mc, reach, cwd) || !viewerMay(mc, reach, path) {
			httpErr(w, http.StatusForbidden, errViewerOutside)
			return
		}
		writeJSON(w, mc.LookAt(path))
		return
	}
	info, err := mc.ResolvePath(cwd, raw)
	if err != nil {
		httpErr(w, 400, err)
		return
	}
	writeJSON(w, info)
}

// handleFsDirs is GET /api/fs/dirs?machine&path&hidden: a folder's subfolders on the machine, for the folder picker.
func (s *Server) handleFsDirs(w http.ResponseWriter, r *http.Request) {
	mc, err := s.machineFor(r, "")
	if err != nil {
		httpErr(w, 404, err)
		return
	}
	listing, err := mc.ListDirs(r.URL.Query().Get("path"), r.URL.Query().Get("hidden") == "1")
	if err != nil {
		httpErr(w, 400, err)
		return
	}
	writeJSON(w, listing)
}

// handleFsTree is GET /api/fs/tree?machine&dir&path: one folder of the project tree under the workspace folder dir —
// path relative to it, "" the folder itself — its entries folders first with git's marks; a viewer's within the
// workspaces alone.
func (s *Server) handleFsTree(w http.ResponseWriter, r *http.Request) {
	mc, err := s.machineFor(r, "")
	if err != nil {
		httpErr(w, 404, err)
		return
	}
	q := r.URL.Query()
	dir, rel := q.Get("dir"), q.Get("path")
	folder, err := filetree.Folder(mc.Paths(), dir, rel)
	if err != nil {
		httpErr(w, 400, err)
		return
	}
	if reach, isViewer := s.viewerReachOn(r.Context(), mc); isViewer && !viewerMay(mc, reach, folder) {
		httpErr(w, http.StatusForbidden, errViewerOutside)
		return
	}
	listing, err := s.trees.List(mc, dir, rel)
	if err != nil {
		httpErr(w, 502, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, listing)
}

// handleFsTrees answers POST /api/fs/trees {machine, dir, paths}: several folders of the tree in one go, one session on
// the machine for all of them — a tree with a dozen folders open read them one at a time before.
func (s *Server) handleFsTrees(w http.ResponseWriter, r *http.Request) {
	mc, err := s.machineFor(r, "")
	if err != nil {
		httpErr(w, 404, err)
		return
	}
	var req struct {
		Dir   string   `json:"dir"`
		Paths []string `json:"paths"`
	}
	if !decode(w, r, &req) {
		return
	}
	if len(req.Paths) > 200 {
		httpErr(w, 400, fmt.Errorf("200 folders at once at most"))
		return
	}
	reach, isViewer := s.viewerReachOn(r.Context(), mc)
	for _, rel := range req.Paths {
		folder, err := filetree.Folder(mc.Paths(), req.Dir, rel)
		if err != nil {
			httpErr(w, 400, err)
			return
		}
		if isViewer && !viewerMay(mc, reach, folder) {
			httpErr(w, http.StatusForbidden, errViewerOutside)
			return
		}
	}
	listings, err := s.trees.ListMany(mc, req.Dir, req.Paths)
	if err != nil {
		httpErr(w, 502, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, map[string]any{"listings": listings})
}

// handleFsFile serves the bytes: text always as text/plain whatever the extension claims, sandboxed and never cached.
func (s *Server) handleFsFile(w http.ResponseWriter, r *http.Request) {
	mc, err := s.machineFor(r, "")
	if err != nil {
		httpErr(w, 404, err)
		return
	}
	path := r.URL.Query().Get("path")
	if !rpath.Absolute(path) {
		httpErr(w, 400, fmt.Errorf("absolute path required (resolve it with /api/fs/stat first)"))
		return
	}
	reach, isViewer := s.viewerReachOn(r.Context(), mc)
	var info machines.FileInfo
	if isViewer {
		path = mc.EffectivePath("", path)
		if !viewerMay(mc, reach, path) {
			httpErr(w, http.StatusForbidden, errViewerOutside)
			return
		}
		info = mc.LookAt(path)
	} else {
		info, err = mc.ResolvePath("", path)
	}
	if err != nil || info.Kind == "missing" || info.Kind == "dir" {
		httpErr(w, 404, fmt.Errorf("not a readable file: %s", path))
		return
	}
	h := w.Header()
	h.Set("Content-Type", info.MIME)
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Cache-Control", "private, no-store")
	h.Set("X-Remuda-Kind", info.Kind)
	h.Set("X-Remuda-Size", strconv.FormatInt(info.Size, 10))
	h.Set("X-Remuda-Max", strconv.FormatInt(info.MaxBytes(), 10))
	if info.Kind != "pdf" { // the browser's PDF viewer refuses a sandboxed document
		h.Set("Content-Security-Policy", "sandbox; default-src 'none'; img-src data:; media-src 'self'; style-src 'unsafe-inline'")
	}
	max := info.MaxBytes()
	if mc.Local() {
		open := mc.Open
		if isViewer {
			open = func(path string) (*os.File, error) { return reach.OpenLocal(path, mc.InStateDir) }
		}
		f, err := open(info.Path)
		if err != nil {
			httpErr(w, 500, err)
			return
		}
		defer f.Close()
		fi, _ := f.Stat()
		var mod time.Time
		if fi != nil {
			mod = fi.ModTime()
		}
		h.Set("X-Remuda-Truncated", strconv.FormatBool(info.Size > max))
		http.ServeContent(w, r, filepath.Base(info.Path), mod, &cappedFile{f, min(info.Size, max)})
		return
	}
	data, truncated, err := mc.ReadRemote(info.Path, max)
	if err != nil {
		httpErr(w, 500, err)
		return
	}
	h.Set("X-Remuda-Truncated", strconv.FormatBool(truncated))
	w.Write(data)
}

// cappedFile lets ServeContent stream at most size bytes of a file.
type cappedFile struct {
	f    *os.File
	size int64
}

func (c *cappedFile) Read(b []byte) (int, error) {
	pos, _ := c.f.Seek(0, 1)
	if pos >= c.size {
		return 0, io.EOF
	}
	if rem := c.size - pos; int64(len(b)) > rem {
		b = b[:rem]
	}
	return c.f.Read(b)
}

func (c *cappedFile) Seek(off int64, whence int) (int64, error) {
	if whence == 2 {
		return c.f.Seek(c.size+off, 0)
	}
	return c.f.Seek(off, whence)
}

func (s *Server) handleFsDiff(w http.ResponseWriter, r *http.Request) {
	mc, err := s.machineFor(r, "")
	if err != nil {
		httpErr(w, 404, err)
		return
	}
	path := r.URL.Query().Get("path")
	if !rpath.Absolute(path) {
		httpErr(w, 400, fmt.Errorf("absolute path required"))
		return
	}
	diff, err := mc.GitDiff(path)
	if err != nil {
		httpErr(w, 500, err)
		return
	}
	writeJSON(w, diff)
}

const (
	maxUploadFiles = 4
	maxUploadBytes = 25 << 20
)

// handleFsUpload stores up to four files (multipart field "file", repeated) in the pane's folder and returns their paths for the prompt.
func (s *Server) handleFsUpload(w http.ResponseWriter, r *http.Request) {
	mc, err := s.machineFor(r, "")
	if err != nil {
		httpErr(w, 404, err)
		return
	}
	pane, err := s.findPane(mc, r.URL.Query().Get("pane"))
	if err != nil {
		httpErr(w, 404, err)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxUploadFiles*maxUploadBytes+1<<20)
	if err := r.ParseMultipartForm(8 << 20); err != nil {
		httpErr(w, 400, fmt.Errorf("upload too large or malformed: %v", err))
		return
	}
	defer r.MultipartForm.RemoveAll()
	parts := r.MultipartForm.File["file"]
	if len(parts) == 0 || len(parts) > maxUploadFiles {
		httpErr(w, 400, fmt.Errorf("send 1–%d files as \"file\"", maxUploadFiles))
		return
	}
	var out []machines.Upload
	for _, part := range parts {
		if part.Size > maxUploadBytes {
			httpErr(w, 413, fmt.Errorf("%s is over %d MB", part.Filename, maxUploadBytes>>20))
			return
		}
		f, err := part.Open()
		if err != nil {
			httpErr(w, 400, err)
			return
		}
		data, err := io.ReadAll(f)
		f.Close()
		if err != nil {
			httpErr(w, 400, err)
			return
		}
		upload, err := mc.SaveUpload(pane.Dir(), part.Filename, data)
		if err != nil {
			httpErr(w, 500, err)
			return
		}
		out = append(out, upload)
	}
	writeJSON(w, map[string]any{"files": out})
}
