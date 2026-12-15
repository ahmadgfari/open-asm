package worker

import (
	"context"
	"syscall"
	"testing"
	"time"

	"oasm-worker/internal/connector"
)

// processCPU returns the user+system CPU time this test process has used.
func processCPU(t *testing.T) time.Duration {
	t.Helper()
	var ru syscall.Rusage
	if err := syscall.Getrusage(syscall.RUSAGE_SELF, &ru); err != nil {
		t.Fatalf("getrusage: %v", err)
	}
	return time.Duration(ru.Utime.Nano() + ru.Stime.Nano())
}

// TestHandleConnectorResultIdleAfterRegistrationDoesNotSpin: once the
// connector registers, the registration channel is closed for good. The drain
// must stop selecting on it; a closed channel is always ready, so selecting on
// it again turns the drain into a busy loop that burns a full CPU core for the
// whole scan (seen in production: ~90% CPU per worker while scans idled).
func TestHandleConnectorResultIdleAfterRegistrationDoesNotSpin(t *testing.T) {
	resetWorkerGlobals()

	client, _, _ := newWorkerTestSetup(t)
	proxy := connector.NewProxy()
	events := make(chan TuiEvent, 64)

	execID := "exec-idle-1"
	bridgeMu.Lock()
	bridge[execID] = &bridgeEntry{jobID: "job-idle-1", category: "vulnerabilities", release: func() {}}
	bridgeMu.Unlock()
	resultCh := make(chan connector.ResultMsg, 8)
	proxy.Register(execID, resultCh)

	done := make(chan struct{})
	go func() {
		handleConnectorResult(context.Background(), execID, client, events, proxy, resultCh, time.Now(), time.Minute, nil, nil)
		close(done)
	}()

	// The connector connects, then the scan runs without sending anything.
	if err := proxy.RegisterConnector(execID, &captureStream{}); err != nil {
		t.Fatalf("RegisterConnector: %v", err)
	}
	time.Sleep(50 * time.Millisecond) // let the drain consume the registration

	const window = 500 * time.Millisecond
	before := processCPU(t)
	time.Sleep(window)
	used := processCPU(t) - before

	proxy.MarkDone(execID)
	proxy.OnConnectorDown(execID)
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("timeout waiting for handleConnectorResult")
	}

	// An idle drain needs next to no CPU; a spinning one uses ~the whole window.
	if used > window/4 {
		t.Fatalf("drain used %s of CPU in %s while idle: busy loop on the closed registration channel", used, window)
	}
}
