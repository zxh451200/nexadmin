package monitorsnap

import "testing"

func TestSnapshotTableName(t *testing.T) {
	if got := (Snapshot{}).TableName(); got != "plg_monitor_snapshot" {
		t.Fatalf("Snapshot.TableName() = %q, want plg_monitor_snapshot", got)
	}
}
