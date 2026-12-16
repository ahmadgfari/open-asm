package execution

import (
	"context"
	"strings"
	"sync"
	"testing"
	"time"

	"oasm-worker/internal/runtime"
)

// fakeTerminator records the proxy-side calls a timeout must make.
type fakeTerminator struct {
	mu     sync.Mutex
	errors map[string]string
	downs  []string
	order  []string
}

func (f *fakeTerminator) SetError(execID, msg string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.errors == nil {
		f.errors = map[string]string{}
	}
	f.errors[execID] = msg
	f.order = append(f.order, "error:"+execID)
}

func (f *fakeTerminator) OnConnectorDown(execID string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.downs = append(f.downs, execID)
	f.order = append(f.order, "down:"+execID)
}

// TestTimeoutCancelNotifiesProxy: when the hard timeout cancels an execution,
// the job's result channel must be closed (OnConnectorDown) with the timeout
// reason recorded first. Without it, a reused pooled container killed by the
// timeout left the drain waiting forever: Cancel evicts the container from the
// proxy, so the stream-death path can no longer find the current owner and
// never closes its channel — the worker slot stays held until restart.
func TestTimeoutCancelNotifiesProxy(t *testing.T) {
	rt := runtime.NewFakeRuntime()
	m := NewManager(rt, 2)
	term := &fakeTerminator{}
	m.SetTerminator(term)
	id := "exec-timeout-1"
	spec := JobSpec{Tool: "nuclei", Image: "ghcr.io/open-asm/nuclei:1.0.0", Limits: map[string]any{JobTimeoutSecondsKey: 1}}
	m.execs[id] = &Execution{ID: id, Spec: spec, State: StateRunning, Handle: runtime.Handle{ID: "fake-1"}}
	m.armTimeout(id, spec)

	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		term.mu.Lock()
		n := len(term.downs)
		term.mu.Unlock()
		if n > 0 {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	term.mu.Lock()
	defer term.mu.Unlock()
	if len(term.downs) != 1 || term.downs[0] != id {
		t.Fatalf("expected OnConnectorDown(%s) once, got %v", id, term.downs)
	}
	if msg := term.errors[id]; !strings.Contains(msg, "timed out after 1s") {
		t.Fatalf("expected timeout reason, got %q", msg)
	}
	if len(term.order) != 2 || term.order[0] != "error:"+id {
		t.Fatalf("SetError must precede OnConnectorDown, got %v", term.order)
	}
}

// TestTimeoutCancelAfterFinishDoesNotNotify: a timer firing for an execution
// that already finished must not touch the proxy (its id may be reused state).
func TestTimeoutCancelAfterFinishDoesNotNotify(t *testing.T) {
	rt := runtime.NewFakeRuntime()
	m := NewManager(rt, 2)
	term := &fakeTerminator{}
	m.SetTerminator(term)
	m.cancelTimeout("exec-gone", time.Second)
	term.mu.Lock()
	defer term.mu.Unlock()
	if len(term.order) != 0 {
		t.Fatalf("expected no proxy calls for a finished execution, got %v", term.order)
	}
}

// TestTrackedReflectsCancel: the drain's safety net relies on Tracked going
// false once the execution is cancelled out from under it.
func TestTrackedReflectsCancel(t *testing.T) {
	rt := runtime.NewFakeRuntime()
	m := NewManager(rt, 2)
	id, err := m.Submit(context.Background(), JobSpec{Tool: "nuclei", Image: "ghcr.io/open-asm/nuclei:1.0.0"})
	if err != nil {
		t.Fatalf("Submit: %v", err)
	}
	if !m.Tracked(id) {
		t.Fatal("expected submitted execution to be tracked")
	}
	if err := m.Cancel(context.Background(), id); err != nil {
		t.Fatalf("Cancel: %v", err)
	}
	if m.Tracked(id) {
		t.Fatal("expected cancelled execution to be untracked")
	}
}
