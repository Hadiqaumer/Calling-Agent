let activityChart = null;

async function renderActivityChart() {
  try {
    const data = await API.dashboard.dailyActivity();
    const days = [...new Set(data.map(d => d.day))].sort();
    const statuses = [...new Set(data.map(d => d.status))];
    const colors = {
      not_answered: '#94a3b8',
      busy: '#f59e0b',
      callback: '#3b82f6',
      interested: '#8b5cf6',
      converted: '#16a34a',
      not_interested: '#64748b',
      wrong_number: '#cbd5e1',
      do_not_call: '#ef4444'
    };

    const datasets = statuses.map(status => ({
      label: status.replace(/_/g, " "),
      data: days.map(day => {
        const row = data.find(d => d.day === day && d.status === status);
        return row ? row.count : 0;
      }),
      backgroundColor: colors[status] || '#999',
      borderRadius: 4
    }));

    const ctx = document.getElementById('activityChart');
    if (!ctx) return;

    if (activityChart) activityChart.destroy();
    activityChart = new Chart(ctx, {
      type: 'bar',
      data: { labels: days, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          x: { stacked: true, grid: { display: false } },
          y: { stacked: true, beginAtZero: true, ticks: { precision: 0 } }
        },
        plugins: {
          legend: { position: 'bottom', labels: { boxWidth: 12, font: { size: 11 } } }
        }
      }
    });
  } catch (e) {
    console.error("Chart error:", e);
  }
}
