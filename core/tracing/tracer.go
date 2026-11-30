// Package tracing 提供 OpenTelemetry 分布式链路追踪支持。
// 默认关闭；启用后向 OTLP HTTP 端点上报 trace，可对接 Jaeger、Tempo、SigNoz 等后端。
package tracing

import (
	"context"
	"sync"

	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp"
	"go.opentelemetry.io/otel/propagation"
	"go.opentelemetry.io/otel/sdk/resource"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	semconv "go.opentelemetry.io/otel/semconv/v1.21.0"
	"go.opentelemetry.io/otel/trace"
)

var (
	mu       sync.Mutex
	provider *sdktrace.TracerProvider
	enabled  bool
)

// Config 链路追踪配置。
type Config struct {
	Enabled     bool    `mapstructure:"enabled" json:"enabled"`           // 是否启用
	Endpoint    string  `mapstructure:"endpoint" json:"endpoint"`         // OTLP HTTP 端点，如 localhost:4318
	Insecure    bool    `mapstructure:"insecure" json:"insecure"`         // 是否使用非 TLS 连接
	SampleRate  float64 `mapstructure:"sample_rate" json:"sample_rate"`   // 采样率 0.0-1.0
	ServiceName string  `mapstructure:"service_name" json:"service_name"` // 服务名称
}

// Init 初始化 tracer provider。关闭时（Enabled=false 或 Endpoint 为空）不做任何操作。
func Init(ctx context.Context, cfg Config) error {
	if !cfg.Enabled || cfg.Endpoint == "" {
		return nil
	}

	opts := []otlptracehttp.Option{
		otlptracehttp.WithEndpoint(cfg.Endpoint),
	}
	if cfg.Insecure {
		opts = append(opts, otlptracehttp.WithInsecure())
	}

	exporter, err := otlptracehttp.New(ctx, opts...)
	if err != nil {
		return err
	}

	serviceName := cfg.ServiceName
	if serviceName == "" {
		serviceName = "nexadmin"
	}

	res, err := resource.Merge(
		resource.Default(),
		resource.NewWithAttributes(
			semconv.SchemaURL,
			semconv.ServiceName(serviceName),
		),
	)
	if err != nil {
		return err
	}

	sampleRate := cfg.SampleRate
	if sampleRate <= 0 {
		sampleRate = 0.1
	} else if sampleRate > 1 {
		sampleRate = 1
	}

	mu.Lock()
	defer mu.Unlock()

	provider = sdktrace.NewTracerProvider(
		sdktrace.WithBatcher(exporter),
		sdktrace.WithResource(res),
		sdktrace.WithSampler(sdktrace.ParentBased(sdktrace.TraceIDRatioBased(sampleRate))),
	)

	otel.SetTracerProvider(provider)
	otel.SetTextMapPropagator(propagation.NewCompositeTextMapPropagator(
		propagation.TraceContext{},
		propagation.Baggage{},
	))

	enabled = true
	return nil
}

// Shutdown 关闭 tracer provider，刷新缓冲区。
func Shutdown(ctx context.Context) error {
	mu.Lock()
	defer mu.Unlock()
	if provider == nil {
		return nil
	}
	return provider.Shutdown(ctx)
}

// Enabled 返回链路追踪是否已启用。
func Enabled() bool {
	mu.Lock()
	defer mu.Unlock()
	return enabled
}

// Tracer 返回一个命名的 tracer。
func Tracer(name string) trace.Tracer {
	return otel.Tracer(name)
}
