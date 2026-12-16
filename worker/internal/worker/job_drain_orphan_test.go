package worker

import (
	"context"
	"strings"
	"testing"
	"time"

	"oasm-worker/internal/connector"
	"oasm-worker/internal/execution"
	"oasm-worker/internal/runtime"
)

// TestHandleConnectorResultFailsWhenExecutionCancelledUnderneath: the
// execution is cancelled by someone else (here: directly, standing in for the
// hard timeout on a reused pooled container) and nobody closes the result
// channel. The drain must notice the execution is gone, fail the job to Core
// and return — not hold the worker slot forever.
func TestHandleConnectorResultFailsWhenExecutionCancelledUnderneath(t *testing.T) {
	resetWorkerGlobals()
	oldInterval := healthPollInterval
	healthPollInterval = 10 * time.Millisecond
	defer func() { healthPollInterval = oldInterval }()

	client, jobsSrv, fakeRT := newWorkerTestSetup(t)
	fakeRT.SetInspectFn(func() runtime.InspectResult {
		return runtime.InspectResult{Running: true, Health: "healthy"}
	})
	mgr := execution.NewManager(fakeRT, 0)
	proxy := connector.NewProxy()
	events := make(chan TuiEvent, 256)

	execID, err := mgr.Submit(context.Background(), execution.JobSpec{Tool: "nuclei", Image: "ghcr.io/open-asm/nuclei:1.0"})
	if err != nil {
		t.Fatalf("mgr.Submit: %v", err)
	}
	released := make(chan struct{})
	bridgeMu.Lock()
	bridge[execID] = &bridgeEntry{jobID: "job-orphan-1", category: "vulnerabilities", release: func() { close(released) }, image: "ghcr.io/open-asm/nuclei:1.0"}
	bridgeMu.Unlock()
	resultCh := make(chan connector.ResultMsg, 4)
	proxy.Register(execID, resultCh)

	done := make(chan struct{})
	go func() {
		handleConnectorResult(context.Background(), execID, client, events, proxy, resultCh, time.Now(), time.Minute, mgr, &tailBuffer{})
		close(done)
	}()

	waitFor(t, 3*time.Second, func() bool { return fakeRT.InspectCallCount() >= 1 })
	if err := mgr.Cancel(context.Background(), execID); err != nil {
		t.Fatalf("Cancel: %v", err)
	}

	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("drain still waiting after its execution was cancelled underneath it")
	}
	select {
	case <-released:
	default:
		t.Fatal("worker slot not released")
	}
	results := jobsSrv.getResults()
	if len(results) == 0 {
		t.Fatal("expected an error submission to Core")
	}
	last := results[len(results)-1]
	if !last.isError || !strings.Contains(last.raw, "no longer tracked") {
		t.Fatalf("expected orphan error to Core, got isError=%t raw=%q", last.isError, last.raw)
	}
}
