package execution

import (
	"context"
	"testing"

	"oasm-worker/internal/runtime"
)

// A sweep tick (gcEgressTokens, every ConnectorSweepInterval) can land while
// Submit is creating or starting the container: the execution is not in
// m.execs yet and its fresh container carries no creator token. The token
// minted for it must survive, or the connector's Register is rejected with
// "invalid token" and the job fails ("container exited early with code 1").
func TestTokenGCDuringSubmitKeepsInFlightToken(t *testing.T) {
	rt := &fakeEgressRT{}
	m := NewManager(rt, 0)
	m.SetPool(NewPoolManager(0, 4, 1))

	var injected string
	rt.createFn = func(_ context.Context, spec runtime.JobSpec, _ runtime.RuntimeOpts) (runtime.Handle, error) {
		injected = spec.ConnectorToken
		m.gcEgressTokens() // sweep tick in the middle of the create
		return runtime.Handle{ID: "c-race", Name: "c-race"}, nil
	}

	id, err := m.Submit(context.Background(), JobSpec{Tool: "nuclei", Image: "img:x"})
	if err != nil {
		t.Fatalf("submit: %v", err)
	}
	tok, ok := m.ExecToken(id)
	if !ok {
		t.Fatal("token of an in-flight Submit was garbage-collected: the connector would be rejected with \"invalid token\"")
	}
	if tok != injected {
		t.Fatalf("token changed: container has %q, manager expects %q", injected, tok)
	}

	// Once the execution is tracked, GC keeps it as before.
	m.gcEgressTokens()
	if _, ok := m.ExecToken(id); !ok {
		t.Fatal("token of a running execution must survive GC")
	}
}

// A Submit that fails before its execution exists leaves no token behind
// once GC has run (no leak through the in-flight bookkeeping).
func TestTokenGCDropsTokenOfFailedSubmit(t *testing.T) {
	rt := &fakeEgressRT{}
	m := NewManager(rt, 0)
	m.SetPool(NewPoolManager(0, 4, 1))
	rt.createFn = func(context.Context, runtime.JobSpec, runtime.RuntimeOpts) (runtime.Handle, error) {
		return runtime.Handle{}, context.DeadlineExceeded
	}
	if _, err := m.Submit(context.Background(), JobSpec{Tool: "nuclei", Image: "img:x"}); err == nil {
		t.Fatal("expected submit to fail")
	}
	m.gcEgressTokens()
	m.tokenMu.RLock()
	defer m.tokenMu.RUnlock()
	if len(m.tokens) != 0 || len(m.inflight) != 0 {
		t.Fatalf("leaked state after failed submit: tokens=%d inflight=%d", len(m.tokens), len(m.inflight))
	}
}
