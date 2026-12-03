import React from 'react';
import StatCard from './StatCard';

interface ModuleDashboardProps {
  theme: 'light' | 'dark';
  moduleName: string;
  moduleIcon: any;
  accentColor: string;
  stats: {
    title: string;
    value: string;
    change?: string;
    icon: any;
    color: string;
    subtext?: string;
    onClick?: () => void;
    active?: boolean;
  }[];
  recentActivity?: {
    title: string;
    subtitle: string;
    time: string;
    status: string;
    statusColor: string;
  }[];
  children?: React.ReactNode;
}

const ModuleDashboard: React.FC<ModuleDashboardProps> = ({
  theme,
  stats,
  children,
}) => {
  // Cap KPI cards strictly to max 4 core metrics in a single horizontal row
  const cappedStats = (stats || []).slice(0, 4);

  return (
    <div className="space-y-4 animate-in fade-in duration-200">
      <div className={`grid grid-cols-2 ${cappedStats.length <= 3 ? 'lg:grid-cols-3' : 'lg:grid-cols-4'} gap-3`}>
        {cappedStats.map((stat, i) => (
          <StatCard key={i} {...stat} theme={theme} />
        ))}
      </div>

      {children && (
        <div>
          {children}
        </div>
      )}
    </div>
  );
};

export default ModuleDashboard;
