import { seedState } from "./seedState";

export const money = (value) => `Rs. ${Number(value || 0).toLocaleString("en-LK")}`;

export const today = () => new Date().toISOString().slice(0, 10);

export const cloneSeed = () => JSON.parse(JSON.stringify(seedState));

// ==========================================
// අලුතෙන් එකතු කරපු Functions (Database එකෙන් දත්ත ගන්න)
// ==========================================
export const fetchEmployeesFromDB = async () => {
  try {
    const response = await fetch('http://localhost:5000/api/v1/employee-credit/employees');
    if (!response.ok) throw new Error('Network response was not ok');
    const data = await response.json();
    return data;
  } catch (error) {
    console.error("Error fetching employees:", error);
    return [];
  }
};

// තනතුරු (Positions) ගන්න Function එක
export const fetchPositionsFromDB = async () => {
  try {
    const response = await fetch('http://localhost:5000/api/v1/employee-credit/positions');
    if (!response.ok) throw new Error('Network response was not ok');
    return await response.json();
  } catch (error) {
    console.error("Error fetching positions:", error);
    return [];
  }
};

// මාසික කාල සීමාවන් (Periods) ගන්න Function එක
export const fetchPeriodsFromDB = async () => {
  try {
    const response = await fetch('http://localhost:5000/api/v1/employee-credit/periods');
    if (!response.ok) throw new Error('Network response was not ok');
    return await response.json();
  } catch (error) {
    console.error("Error fetching periods:", error);
    return [];
  }
};