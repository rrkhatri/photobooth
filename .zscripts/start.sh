#!/bin/sh

set -e

# 获取脚本所在目录
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
BUILD_DIR="$SCRIPT_DIR"

# 存储所有子进程的 PID
pids=""

# 清理函数：优雅关闭所有服务
cleanup() {
    echo ""
    echo "🛑 正在关闭所有服务..."
    
    # 发送 SIGTERM 信号给所有子进程
    for pid in $pids; do
        if kill -0 "$pid" 2>/dev/null; then
            service_name=$(ps -p "$pid" -o comm= 2>/dev/null || echo "unknown")
            echo "   关闭进程 $pid ($service_name)..."
            kill -TERM "$pid" 2>/dev/null
        fi
    done
    
    # 等待所有进程退出（最多等待 5 秒）
    sleep 1
    for pid in $pids; do
        if kill -0 "$pid" 2>/dev/null; then
            # 如果还在运行，等待最多 4 秒
            timeout=4
            while [ $timeout -gt 0 ] && kill -0 "$pid" 2>/dev/null; do
                sleep 1
                timeout=$((timeout - 1))
            done
            # 如果仍然在运行，强制关闭
            if kill -0 "$pid" 2>/dev/null; then
                echo "   强制关闭进程 $pid..."
                kill -KILL "$pid" 2>/dev/null
            fi
        fi
    done
    
    echo "✅ 所有服务已关闭"
    exit 0
}

echo "🚀 开始启动所有服务..."
echo ""

# 切换到构建目录
cd "$BUILD_DIR" || exit 1

ls -lah

# Python 依赖在构建阶段安装进部署产物，不复用 Sandbox 的 /home/z/.venv。
# Next.js 及其启动的子进程都会继承这组路径。
if [ -d "/app/python-runtime/site-packages" ]; then
    export PYTHONPATH="/app/python-runtime/site-packages:/app/next-service-dist${PYTHONPATH:+:$PYTHONPATH}"
    export PATH="/app/python-runtime/site-packages/bin:$PATH"
    export PYTHONDONTWRITEBYTECODE=1
    export PYTHONUNBUFFERED=1
    echo "🐍 已启用部署包内 Python runtime: $(python --version 2>&1)"
fi

# 启动 Next.js 服务器
if [ -f "./next-service-dist/server.js" ]; then
    echo "🚀 启动 Next.js 服务器..."
    cd next-service-dist/ || exit 1
    
    # 设置环境变量
    export NODE_ENV=production
    export PORT="${PORT:-3000}"
    export HOSTNAME="${HOSTNAME:-0.0.0.0}"

    # Prisma schema 使用 MySQL（provider "mysql"）——必须提供可达的
    # MySQL 连接串，数据库文件不再打包。首次部署前先应用表结构：
    #   bun run db:push            （简单部署）
    #   bunx prisma migrate deploy （使用 prisma/migrations）
    if [ -z "${DATABASE_URL:-}" ]; then
        echo "❌ DATABASE_URL 未设置"
        echo "   应用使用 MySQL 数据库，请设置 DATABASE_URL，例如："
        echo "   mysql://user:password@host:3306/booth_for_two"
        echo "   并先通过 bun run db:push 或 prisma migrate deploy 应用表结构"
        exit 1
    fi

    case "$DATABASE_URL" in
        mysql://*)
            echo "🗄️  使用外部 MySQL 数据库 (DATABASE_URL)"
            ;;
        *)
            echo "❌ DATABASE_URL 必须以 mysql:// 开头（Prisma schema 使用 MySQL）"
            exit 1
            ;;
    esac

    # 照片存储模式：S3 相关环境变量齐全时走对象存储（私有桶，经应用鉴权路由读取），
    # 否则写入本地磁盘 PHOTO_STORAGE_DIR（默认 ./storage/photos，注意需要持久化卷）
    if [ -n "${AWS_ACCESS_KEY_ID:-}" ] && [ -n "${AWS_SECRET_ACCESS_KEY:-}" ] && [ -n "${S3_BUCKET:-}" ]; then
        echo "📷 照片存储: S3 兼容对象存储 (S3_BUCKET=${S3_BUCKET})"
    else
        echo "📷 照片存储: 本地文件系统 (PHOTO_STORAGE_DIR=${PHOTO_STORAGE_DIR:-./storage/photos})"
        echo "   ⚠️  本地存储需要持久化磁盘；临时文件系统平台重启后照片会丢失"
    fi
    # 过期照片清理调度器随服务启动（CLEANUP_ENABLED=false 可关闭，改用外部 cron）
    if [ "${CLEANUP_ENABLED:-}" = "false" ]; then
        echo "🧹 过期照片清理: 已禁用 (CLEANUP_ENABLED=false) — 请自行运行 scripts/cleanup-once.ts"
    else
        echo "🧹 过期照片清理: 内置调度器已启动 (每 ${CLEANUP_INTERVAL_SECONDS:-60} 秒)"
    fi
    
    # 后台启动 Next.js
    bun server.js &
    NEXT_PID=$!
    pids="$NEXT_PID"
    
    # 等待一小段时间检查进程是否成功启动
    sleep 1
    if ! kill -0 "$NEXT_PID" 2>/dev/null; then
        echo "❌ Next.js 服务器启动失败"
        exit 1
    else
        echo "✅ Next.js 服务器已启动 (PID: $NEXT_PID, Port: $PORT)"
    fi
    
    cd ../
else
    echo "⚠️  未找到 Next.js 服务器文件: ./next-service-dist/server.js"
fi

# 启动 mini-services
if [ -f "./mini-services-start.sh" ]; then
    echo "🚀 启动 mini-services..."
    
    # 运行启动脚本（从根目录运行，脚本内部会处理 mini-services-dist 目录）
    sh ./mini-services-start.sh &
    MINI_PID=$!
    pids="$pids $MINI_PID"
    
    # 等待一小段时间检查进程是否成功启动
    sleep 1
    if ! kill -0 "$MINI_PID" 2>/dev/null; then
        echo "⚠️  mini-services 可能启动失败，但继续运行..."
    else
        echo "✅ mini-services 已启动 (PID: $MINI_PID)"
    fi
elif [ -d "./mini-services-dist" ]; then
    echo "⚠️  未找到 mini-services 启动脚本，但目录存在"
else
    echo "ℹ️  mini-services 目录不存在，跳过"
fi

# 启动 Caddy（如果存在 Caddyfile）
echo "🚀 启动 Caddy..."

# Caddy 作为前台进程运行（主进程）
echo "✅ Caddy 已启动（前台运行）"
echo ""
echo "🎉 所有服务已启动！"
echo ""
echo "💡 按 Ctrl+C 停止所有服务"
echo ""

# Caddy 作为主进程运行
exec caddy run --config Caddyfile --adapter caddyfile
